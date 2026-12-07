import { fileURLToPath } from 'node:url';
import { createFooter } from './codex/footer';
import { createFooterRpc, serveLines } from './codex/server';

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
  const footer = createFooter({ command, args, demo });
  const rpc = createFooterRpc({ footer, demo, version: process.env.CLAUDINHO_VERSION ?? '0.0.0' });
  // A signal closes the footer and ends the input, so the server settles and the process exits.
  const stop = () => { footer.close(); process.stdin.destroy(); };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  // Settles when Codex closes stdin or stdout fails (EPIPE: Codex gone); never rejects.
  await serveLines(process.stdin, process.stdout, rpc.handle);
  footer.close();
  process.stdin.destroy();
}
main().catch(() => { process.stderr.write('Claudinho footer could not start. Re-run claudinho init codex after reinstalling the CLI.\n'); process.exitCode = 1; });
