async function retryFileOperation(operation, maxRetries = 3) {
  for (let i = 0; i < maxRetries; i++) {
    try {
      return await operation()
    } catch (error) {
      if (i === maxRetries - 1) throw error
      await new Promise((resolve) => setTimeout(resolve, Math.pow(2, i) * 10))
    }
  }
}

export function createSimpleOnSuccess() {
  return async () => {
    const fs = await import('fs/promises')
    const path = await import('path')

    try {
      await retryFileOperation(async () => {
        await fs.mkdir('dist/cjs', { recursive: true })
        await fs.mkdir('dist/esm', { recursive: true })
      })

      let files
      try {
        files = await fs.readdir('dist')
      } catch (error) {
        if (error.code === 'ENOENT') {
          console.warn('Warning: dist directory not found after build')
          return
        }
        throw error
      }

      for (const file of files) {
        if (file === 'cjs' || file === 'esm') continue
        const srcPath = path.join('dist', file)
        try {
          const stat = await fs.stat(srcPath)
          if (stat.isFile()) {
            const destDir = file.endsWith('.cjs') || file.endsWith('.d.cts') 
              ? 'dist/cjs' 
              : (file.endsWith('.js') || file.endsWith('.d.ts') ? 'dist/esm' : null)
            
            if (destDir) {
              await retryFileOperation(async () => {
                await fs.rename(srcPath, path.join(destDir, file))
              })
            }
          }
        } catch (error) {
          if (error.code !== 'ENOENT' && error.code !== 'EEXIST') {
            console.warn(`Warning: Failed to move ${file}:`, error.message)
          }
        }
      }

      await retryFileOperation(async () => {
        await fs.writeFile(
          'dist/cjs/package.json',
          JSON.stringify({ type: 'commonjs', sideEffects: false }, null, 2),
        )
      })
      await retryFileOperation(async () => {
        await fs.writeFile(
          'dist/esm/package.json',
          JSON.stringify({ type: 'module', sideEffects: false }, null, 2),
        )
      })
    } catch (error) {
      console.warn('Warning: onSuccess hook encountered an error:', error.message)
    }
  }
}

export function createNestedOnSuccess() {
  return async () => {
    const fs = await import('fs/promises')
    const path = await import('path')

    try {
      await retryFileOperation(async () => {
        await fs.mkdir('dist/cjs', { recursive: true })
        await fs.mkdir('dist/esm', { recursive: true })
      })

      const moveFiles = async (dir) => {
        try {
          const files = await fs.readdir(dir, { withFileTypes: true })
          for (const file of files) {
            if (file.name === 'cjs' || file.name === 'esm') continue
            const srcPath = path.join(dir, file.name)

            if (file.isDirectory()) {
              await moveFiles(srcPath)
            } else {
              try {
                const relativePath = path.relative('dist', srcPath)
                const isCjs = file.name.endsWith('.cjs') || file.name.endsWith('.d.cts')
                const isEsm = file.name.endsWith('.js') || file.name.endsWith('.d.ts')
                
                if (isCjs || isEsm) {
                  const destPath = path.join(
                    isCjs ? 'dist/cjs' : 'dist/esm',
                    relativePath
                  )
                  await retryFileOperation(async () => {
                    await fs.mkdir(path.dirname(destPath), { recursive: true })
                    await fs.rename(srcPath, destPath)
                  })
                }
              } catch (error) {
                if (error.code !== 'ENOENT' && error.code !== 'EEXIST') {
                  console.warn(`Warning: Failed to move ${srcPath}:`, error.message)
                }
              }
            }
          }
        } catch (error) {
          if (error.code !== 'ENOENT') {
            throw error
          }
        }
      }

      try {
        await fs.access('dist')
        await moveFiles('dist')
      } catch (error) {
        if (error.code === 'ENOENT') {
          console.warn('Warning: dist directory not found after build')
          return
        }
        throw error
      }

      const cleanEmptyDirs = async (dir) => {
        try {
          const files = await fs.readdir(dir, { withFileTypes: true })
          for (const file of files) {
            if (file.name === 'cjs' || file.name === 'esm') continue
            const filePath = path.join(dir, file.name)
            if (file.isDirectory()) {
              await cleanEmptyDirs(filePath)
              try {
                await fs.rmdir(filePath)
              } catch {
              }
            }
          }
        } catch (error) {
          if (error.code !== 'ENOENT') {
            throw error
          }
        }
      }
      await cleanEmptyDirs('dist')

      await retryFileOperation(async () => {
        await fs.writeFile(
          'dist/cjs/package.json',
          JSON.stringify({ type: 'commonjs', sideEffects: false }, null, 2),
        )
      })
      await retryFileOperation(async () => {
        await fs.writeFile(
          'dist/esm/package.json',
          JSON.stringify({ type: 'module', sideEffects: false }, null, 2),
        )
      })
    } catch (error) {
      console.warn('Warning: onSuccess hook encountered an error:', error.message)
    }
  }
}
