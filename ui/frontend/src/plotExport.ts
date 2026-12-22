import { init, use, type EChartsType } from 'echarts/core';
import { SVGRenderer } from 'echarts/renderers';

use([SVGRenderer]);
const font = '12px "Segoe UI", Arial, sans-serif';
const svgNS = 'http://www.w3.org/2000/svg';

interface ChartLine {
  id?: string;
  name?: string;
  lineStyle?: {color?: string; type?: string | number[]; width?: number};
}
interface Key { text: string; color: string; dash: number[]; x: number; y: number; }

function legend(chart: EChartsType) {
  const options = chart.getOption() as { series?: ChartLine[]; textStyle?: {color?: string} };
  const measure = document.createElement('canvas').getContext('2d')!;
  measure.font = font;
  const keys: Key[] = [];
  let x = 14, y = 16;
  for (const series of options.series ?? []) {
    if (!series.id?.startsWith('0.') || !series.name) continue;
    const style = series.lineStyle;
    const dash = Array.isArray(style?.type) ? style.type : style?.type === 'dashed' ? [8,4] : style?.type === 'dotted' ? [2,3] : [];
    const width = Math.ceil(measure.measureText(series.name).width) + 52;
    if (x + width > chart.getWidth() && x > 14) { x = 14; y += 20; }
    keys.push({text: series.name, color: style?.color ?? '#555', dash, x, y});
    x += width;
  }
  return {keys, height: keys.length ? y + 9 : 0, ink: options.textStyle?.color ?? '#777'};
}

// The live switches below the chart are HTML. Preserve the active line keys in both file formats.
export async function exportPlot(chart: EChartsType, format: 'png' | 'svg', background: string) {
  const {keys, height, ink} = legend(chart);
  const width = chart.getWidth(), plotHeight = chart.getHeight();
  if (format === 'png') {
    const url = chart.getDataURL({type:'png', pixelRatio:2, backgroundColor:background});
    if (!height) return url.split(',')[1];
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = width * 2;
    canvas.height = (plotHeight + height) * 2;
    const ctx = canvas.getContext('2d')!;
    ctx.scale(2, 2);
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, plotHeight + height);
    ctx.drawImage(image, 0, 0, width, plotHeight);
    ctx.translate(0, plotHeight);
    ctx.font = font;
    for (const {x, y, color, text, dash} of keys) {
      ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.setLineDash(dash);
      ctx.beginPath(); ctx.moveTo(x, y-4); ctx.lineTo(x+26, y-4); ctx.stroke();
      ctx.fillStyle = ink; ctx.fillText(text, x+32, y);
    }
    return canvas.toDataURL('image/png').split(',')[1];
  }
  const temp = init(document.createElement('div'), undefined, {renderer:'svg', width, height:plotHeight, ssr:true});
  try {
    temp.setOption({...chart.getOption(), animation:false, backgroundColor:background});
    const doc = new DOMParser().parseFromString(temp.renderToSVGString(), 'image/svg+xml');
    const svg = doc.documentElement;
    svg.setAttribute('height', String(plotHeight + height));
    svg.setAttribute('viewBox', '0 0 ' + width + ' ' + (plotHeight + height));
    function element(tag: string, attrs: Record<string,string | number>) {
      const node = doc.createElementNS(svgNS, tag);
      for (const [k,v] of Object.entries(attrs)) node.setAttribute(k, String(v));
      svg.appendChild(node);
      return node;
    }
    element('rect', {x:0, y:plotHeight, width, height, fill:background});
    for (const key of keys) {
      const y = plotHeight + key.y;
      element('line', {x1:key.x,x2:key.x+26,y1:y-4,y2:y-4,stroke:key.color,'stroke-width':2,'stroke-dasharray':key.dash.join(' ') || 'none'});
      element('text', {x:key.x+32,y,fill:ink,'font-size':12,'font-family':'Segoe UI, Arial, sans-serif'}).textContent=key.text;
    }
    return new XMLSerializer().serializeToString(doc);
  } finally { temp.dispose(); }
}
