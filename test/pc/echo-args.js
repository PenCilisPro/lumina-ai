// Stands in for wsl.exe: prints the arguments it was started with, as JSON.
// ECHO_STDERR makes it also write that line to stderr; ECHO_EXIT sets its exit code.
process.stdout.write(JSON.stringify(process.argv.slice(2)) + '\n');
if (process.env.ECHO_STDERR) process.stderr.write(process.env.ECHO_STDERR + '\n');
process.exitCode = Number(process.env.ECHO_EXIT || 0);
