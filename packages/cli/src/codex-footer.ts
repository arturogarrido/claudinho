import { fileURLToPath } from 'node:url';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { buildFooterServer } from './codex/server';

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const demo = argv[0] === '--demo';
  if (demo) argv.shift();
  if (demo) {
    if (argv.shift() !== '--' || !argv[0]) throw new Error('Demo mode requires an explicit isolated wrapper command.');
  }
  if (!demo && argv.length) throw new Error('This stdio provider takes no arguments (test override: --demo -- <command> [args]).');
  const [command = process.execPath, ...customArgs] = argv;
  const args = argv.length ? customArgs : [fileURLToPath(new URL('./index.js', import.meta.url))];
  const { server, footer } = buildFooterServer({ command, args, demo });
  const stop = () => { footer.close(); void server.close(); };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  await server.connect(new StdioServerTransport());
}
main().catch(() => { process.stderr.write('Claudinho footer could not start. Re-run claudinho init codex after reinstalling the CLI.\n'); process.exitCode = 1; });
