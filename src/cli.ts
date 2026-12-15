#!/usr/bin/env node

// Hooks are on Antigravity's critical path: keep bare invocations out of the
// command parser and the management/run entry points.
if (process.argv.length === 3 && process.argv[2] === 'guard') {
  const { guardStdin } = await import('./guard.js');
  process.stdout.write(JSON.stringify(await guardStdin()) + '\n');
} else {
  await import('./commands.js');
}
