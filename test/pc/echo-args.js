// prints the arguments it was started with, as JSON (stands in for wsl.exe)
process.stdout.write(JSON.stringify(process.argv.slice(2)));
