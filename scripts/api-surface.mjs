const fields = [
  'name',
  'exports',
  'peerDependencies',
  'peerDependenciesMeta',
  'dependencies',
  'engines',
  'files',
];

export function apiSurface(artifacts) {
  return Object.fromEntries(
    artifacts.map(({ manifest }) => [
      manifest.name,
      Object.fromEntries(
        fields
          .filter((field) => Object.hasOwn(manifest, field))
          .map((field) => [field, manifest[field]]),
      ),
    ]),
  );
}

export function apiSurfaceTree(surface) {
  return { apiSurface: surface };
}
