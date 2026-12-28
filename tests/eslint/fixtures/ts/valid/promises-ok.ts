await Promise.resolve('ready');

await Promise.all([1, 2].map((value) => Promise.resolve(value)));
