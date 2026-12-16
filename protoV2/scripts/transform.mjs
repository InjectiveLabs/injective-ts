// assertAnnotated(code, fileName, { js }) is that gate on its own. A leading PURE covers only
// the outermost call, so nested calls in arguments need their own annotation; esbuild's
// `/* @__PURE__ */` form (enum IIFEs included) is accepted.
import ts from 'typescript'

const PURE = /[@#]__PURE__/

// The annotation sits in the trivia before the node (TS calls a same-line comment trailing,
// so the comment-range helpers miss it).
const hasPure = (code, node) => PURE.test(code.slice(node.pos, node.getStart()))

const isRelative = (spec) => spec.startsWith('./') || spec.startsWith('../')

const isAnnotatable = (node) =>
  ts.isNewExpression(node) &&
  ts.isIdentifier(node.expression) &&
  (node.expression.text.endsWith('$Type') ||
    node.expression.text === 'ServiceType')

function unannotatedEffects(code, source, expr, found) {
  const visit = (node) => {
    if (!node) {
      return
    }

    if (
      ts.isFunctionExpression(node) ||
      ts.isArrowFunction(node) ||
      ts.isClassExpression(node) ||
      ts.isFunctionDeclaration(node)
    ) {
      return
    }

    if (
      ts.isCallExpression(node) ||
      ts.isNewExpression(node) ||
      ts.isTaggedTemplateExpression(node)
    ) {
      if (
        !hasPure(code, node) &&
        !(
          ts.isParenthesizedExpression(node.parent) &&
          hasPure(code, node.parent)
        )
      ) {
        found.push(node)
      }

      // The callee itself and every argument are evaluated eagerly; check them too.
      // An arrow/function callee (an IIFE) is covered by the call's annotation.
      const callee = ts.isTaggedTemplateExpression(node)
        ? node.tag
        : node.expression
      const inner = ts.isParenthesizedExpression(callee)
        ? callee.expression
        : callee

      if (!ts.isArrowFunction(inner) && !ts.isFunctionExpression(inner)) {
        visit(callee)
      }

      ;(node.arguments ?? []).forEach(visit)

      return
    }

    ts.forEachChild(node, visit)
  }

  visit(expr)

  return found
}

const INERT_STATEMENT = [
  ts.isImportDeclaration,
  ts.isExportDeclaration,
  ts.isInterfaceDeclaration,
  ts.isTypeAliasDeclaration,
  ts.isFunctionDeclaration,
  ts.isEnumDeclaration,
  ts.isEmptyStatement,
]

export function assertAnnotated(
  code,
  fileName = 'file.ts',
  { js = false } = {},
) {
  const source = ts.createSourceFile(
    fileName,
    code,
    ts.ScriptTarget.Latest,
    true,
    js ? ts.ScriptKind.JS : ts.ScriptKind.TS,
  )
  const found = []

  for (const statement of source.statements) {
    if (ts.isExpressionStatement(statement)) {
      if (!ts.isStringLiteral(statement.expression)) {
        found.push(statement)
      }

      continue
    }

    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name)) {
          found.push(declaration)
        }

        unannotatedEffects(code, source, declaration.initializer, found)
      }

      continue
    }

    if (ts.isClassDeclaration(statement)) {
      for (const clause of statement.heritageClauses ?? []) {
        clause.types.forEach((type) =>
          unannotatedEffects(code, source, type.expression, found),
        )
      }

      for (const member of statement.members) {
        const isStatic =
          ts.getCombinedModifierFlags(member) & ts.ModifierFlags.Static

        if (ts.isClassStaticBlockDeclaration(member)) {
          found.push(member)
        } else if (isStatic && ts.isPropertyDeclaration(member)) {
          unannotatedEffects(code, source, member.initializer, found)
        }

        if (member.name && ts.isComputedPropertyName(member.name)) {
          unannotatedEffects(code, source, member.name.expression, found)
        }
      }

      continue
    }

    if (ts.isExportAssignment(statement)) {
      unannotatedEffects(code, source, statement.expression, found)
      continue
    }

    if (!INERT_STATEMENT.some((is) => is(statement))) {
      found.push(statement)
    }
  }

  if (found.length) {
    const where = found
      .slice(0, 5)
      .map((node) => {
        const { line } = source.getLineAndCharacterOfPosition(
          node.getStart(source),
        )

        return `  ${fileName}:${line + 1}: ${node.getText(source).replace(/\s+/g, ' ').slice(0, 100)}`
      })
      .join('\n')

    throw new Error(
      `${found.length} unannotated top-level call(s)/new(s):\n${where}`,
    )
  }
}

export function transformGenerated(code, fileName = 'file.ts') {
  const source = ts.createSourceFile(
    fileName,
    code,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  )
  const edits = []
  let imports = 0
  let pure = 0

  for (const statement of source.statements) {
    if (
      (ts.isImportDeclaration(statement) ||
        ts.isExportDeclaration(statement)) &&
      statement.moduleSpecifier &&
      ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      const spec = statement.moduleSpecifier.text

      if (isRelative(spec) && !spec.endsWith('.js')) {
        edits.push({ pos: statement.moduleSpecifier.getEnd() - 1, text: '.js' })
        imports++
      }
    }

    if (ts.isVariableStatement(statement)) {
      for (const { initializer } of statement.declarationList.declarations) {
        if (
          initializer &&
          isAnnotatable(initializer) &&
          !hasPure(code, initializer)
        ) {
          edits.push({
            pos: initializer.getStart(source),
            text: '/*#__PURE__*/ ',
          })
          pure++
        }
      }
    }
  }

  let out = code

  for (const edit of edits.sort((a, b) => b.pos - a.pos)) {
    out = out.slice(0, edit.pos) + edit.text + out.slice(edit.pos)
  }

  assertAnnotated(out, fileName)

  return { code: out, imports, pure }
}
