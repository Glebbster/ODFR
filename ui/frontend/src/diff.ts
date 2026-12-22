export function changedLines(before: string[], after: string[]) {
  const beforeChanges = before.map(() => true);
  const afterChanges = after.map(() => true);
  if (before.length * after.length > 1_000_000) {
    return {
      before: before.map((line, i) => line !== after[i]),
      after: after.map((line, i) => line !== before[i]),
    };
  }
  const matches = Array.from({ length: before.length + 1 }, () => new Uint32Array(after.length + 1));
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) {
      matches[i][j] = before[i] === after[j] ? 1 + matches[i + 1][j + 1] : Math.max(matches[i + 1][j], matches[i][j + 1]);
    }
  }
  let i = 0;
  let j = 0;
  while (i < before.length && j < after.length) {
    if (before[i] === after[j]) {
      beforeChanges[i++] = false;
      afterChanges[j++] = false;
    } else if (matches[i + 1][j] >= matches[i][j + 1]) {
      i++;
    } else {
      j++;
    }
  }
  return { before: beforeChanges, after: afterChanges };
}
