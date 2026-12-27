export function nearestAzimuth(angles: readonly number[], degrees: number): number {
  const turn = ((degrees % 360) + 360) % 360;
  let index = 0, distance = Infinity;
  angles.forEach((angle, i) => {
    const gap = Math.abs(turn - angle);
    const wrapped = Math.min(gap, 360 - gap);
    if (wrapped < distance) { index = i; distance = wrapped; }
  });
  return index;
}

export function radialPoint(beta: number, value: number, maximum: number, radius: number): [number, number] {
  const angle = beta * Math.PI / 180;
  const r = maximum ? radius * Math.abs(value) / maximum : 0;
  return [r * Math.cos(angle), -r * Math.sin(angle)];
}

// Break the polar line at true zero crossings, so the sign is preserved on a magnitude radius.
export function polarSegments(beta: number[], values: number[], project: (b: number, v: number) => string) {
  const paths: { negative: boolean; path: string }[] = [];
  if (!values.length) return paths;
  let negative = values[0] < 0, path = 'M' + project(beta[0], values[0]);
  for (let i = 1; i < values.length; i++) {
    const v = values[i], prev = values[i - 1];
    if ((v < 0) !== negative) {
      const zero = beta[i - 1] + (beta[i] - beta[i - 1]) * prev / (prev - v);
      const center = project(zero, 0);
      paths.push({ negative, path: path + 'L' + center });
      path = 'M' + center;
      negative = v < 0;
    }
    path += 'L' + project(beta[i], v);
  }
  paths.push({ negative, path });
  return paths;
}
