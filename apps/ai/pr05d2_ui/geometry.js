// Pixel transform for the viewport. Stored boxes always use normalized original-image axes.
export function viewport(width, height, imageWidth, imageHeight, rotation, zoom, dx = 0, dy = 0) {
  const angle = rotation * Math.PI / 180;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const rotatedWidth = Math.abs(cos) * imageWidth + Math.abs(sin) * imageHeight;
  const rotatedHeight = Math.abs(sin) * imageWidth + Math.abs(cos) * imageHeight;
  const scale = zoom * Math.min(width / rotatedWidth, height / rotatedHeight);
  const a = cos * scale, b = sin * scale, c = -sin * scale, d = cos * scale;
  return {a,b,c,d,e:(width/2 + dx) - (a*imageWidth+c*imageHeight)/2,
                  f:(height/2 + dy) - (b*imageWidth+d*imageHeight)/2};
}
export function sourcePoint(matrix, x, y, width, height) {
  const {a,b,c,d,e,f} = matrix;
  const determinant = a*d - b*c;
  const clamp = value => Math.min(1, Math.max(0, value));
  return [clamp((d*(x-e)-c*(y-f))/determinant/width), clamp((a*(y-f)-b*(x-e))/determinant/height)];
}
export function normalizedBox(a, b) {
  const round = value => Number(value.toFixed(6));
  const x = round(Math.min(a[0], b[0])), y = round(Math.min(a[1], b[1]));
  return [x, y, round(Math.max(a[0], b[0]) - x), round(Math.max(a[1], b[1]) - y)];
}
