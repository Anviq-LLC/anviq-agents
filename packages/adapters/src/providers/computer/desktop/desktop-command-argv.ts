/** Batch files require cmd.exe and cannot be executed directly. */
const WINDOWS_SHELL_SCRIPT = /\.(?:bat|cmd)$/i;

/**
 * Argv for `spawn` with `shell: false`. Punctuation in paths and arguments is literal.
 */
export function directCommandArgv(argv: readonly string[]): string[] | undefined {
  if (!Array.isArray(argv) || argv.length === 0) return undefined;
  if (argv.some((arg) => typeof arg !== "string" || arg.includes("\0"))) return undefined;
  const command = argv[0];
  if (!command || WINDOWS_SHELL_SCRIPT.test(command)) return undefined;
  return [...argv];
}
