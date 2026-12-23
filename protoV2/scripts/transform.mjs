import ts from 'typescript'

const isRelative = (spec) => spec.startsWith('./') || spec.startsWith('../')

// transformGenerated(code) rewrites protoc-gen-ts output so it resolves under
// `nodenext`: relative import and export specifiers get a `.js` extension.
export function transformGenerated(code) {
  const source = ts.createSourceFile(
    'file.ts',
    code,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  )
  const edits = []

  for (const statement of source.statements) {
    if (
      (ts.isImportDeclaration(statement) ||
        ts.isExportDeclaration(statement)) &&
      statement.moduleSpecifier &&
      ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      const spec = statement.moduleSpecifier.text

      if (isRelative(spec) && !spec.endsWith('.js')) {
        edits.push(statement.moduleSpecifier.getEnd() - 1)
      }
    }
  }

  let out = code

  for (const pos of edits.sort((a, b) => b - a)) {
    out = `${out.slice(0, pos)}.js${out.slice(pos)}`
  }

  return { code: out, imports: edits.length }
}
