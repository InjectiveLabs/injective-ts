// Posts the publish result to Slack. Configured entirely through env vars:
// SLACK_API, GIT_ACTOR, GIT_LATEST_COMMIT_MESSAGE, JOB_STATUS, RUN_URL.
// Always exits 0 so a Slack problem never fails the workflow step.
const fs = require('fs')

const SUMMARY_PATH = './pnpm-publish-summary.json'

function readSummary() {
  if (!fs.existsSync(SUMMARY_PATH)) {
    return undefined
  }

  return JSON.parse(fs.readFileSync(SUMMARY_PATH, { encoding: 'utf8' }))
}

const formatPackage = ({ name, version }) => `${name}@${version}`

function buildFailureMessage(summary) {
  const { RUN_URL, GIT_ACTOR } = process.env
  const run = `<${RUN_URL}|Run>`
  const actor = GIT_ACTOR ? ` (${GIT_ACTOR})` : ''
  const published = summary?.publishedPackages ?? []
  const failed = summary?.failedPackages ?? []

  let detail

  if (failed.length > 0) {
    const total = published.length + failed.length

    detail = `${published.length}/${total} published; failed: ${failed
      .map((pkg) => `\`${formatPackage(pkg)}\``)
      .join(', ')}`
  } else if (summary) {
    detail = `all ${published.length} published, a later step failed`
  } else {
    detail = 'failed before publishing'
  }

  return { text: `Publish FAILED${actor}: ${detail}. ${run}` }
}

function buildSuccessMessage(publishedPackages) {
  const { GIT_ACTOR, GIT_LATEST_COMMIT_MESSAGE } = process.env
  const title = GIT_LATEST_COMMIT_MESSAGE
    ? `${GIT_LATEST_COMMIT_MESSAGE} (${GIT_ACTOR})`
    : `Published packages: ${GIT_ACTOR}`

  return {
    text: 'Published packages',
    blocks: [
      {
        type: 'rich_text',
        elements: [
          {
            type: 'rich_text_section',
            elements: [{ type: 'text', text: title, style: { bold: true } }],
          },
          {
            type: 'rich_text_list',
            elements: publishedPackages.map((pkg) => ({
              type: 'rich_text_section',
              elements: [{ type: 'text', text: `${pkg.name}: ${pkg.version}` }],
            })),
            style: 'bullet',
            indent: 0,
          },
        ],
      },
    ],
  }
}

async function post(message) {
  const response = await fetch(process.env.SLACK_API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(message),
  })

  console.log(`Slack responded with HTTP ${response.status}`)

  if (!response.ok) {
    console.log(
      `::warning::Slack rejected the message: ${await response.text()}`,
    )
  }
}

async function main() {
  if (!process.env.SLACK_API) {
    console.error('missing slack api endpoint')

    return
  }

  const summary = readSummary()

  if (process.env.JOB_STATUS === 'failure') {
    return post(buildFailureMessage(summary))
  }

  if (!summary) {
    console.log('No publish summary file found, nothing to broadcast.')

    return
  }

  const published = summary.publishedPackages

  if (published.length === 0) {
    console.log('No packages were published according to the summary file.')

    return
  }

  return post(buildSuccessMessage(published))
}

main().catch((e) => {
  console.log(`::warning::Slack broadcast failed: ${e.message}`)
})
