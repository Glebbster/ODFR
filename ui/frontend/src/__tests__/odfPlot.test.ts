import { expect, it } from 'vitest';
import { nearestAzimuth, radialPoint, polarSegments } from '../odfPlot';

it('wraps the heatmap seam and selects the nearest actual slice', () => {
  const angles = [0,90,180,270];
  expect(nearestAzimuth(angles, 359)).toBe(0);
  expect(nearestAzimuth(angles, -85)).toBe(3);
  expect(nearestAzimuth(angles, 102)).toBe(1);
});

it('preserves the angle of a negative polar value and splits its line at zero', () => {
  const [x,y] = radialPoint(90,-2,4,10);
  expect(x).toBeCloseTo(0); expect(y).toBeCloseTo(-5);
  const segments = polarSegments([0,60,120], [1,-1,1],(b,v) => [b,v].join(','));
  expect(segments).toEqual([
    {negative:false,path:'M0,1L30,0'},
    {negative:true,path:'M30,0L60,-1L90,0'},
    {negative:false,path:'M90,0L120,1'},
  ]);
});
