const esc = (s) => String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));

export function buildGpx(ride, points) {
  const name = ride.name || `Viraj ${new Date(ride.start).toLocaleString('tr-TR')}`;
  const segs = [];
  let cur = null;
  let curSeg = null;
  for (const p of points) {
    if (p.seg !== curSeg) { cur = []; segs.push(cur); curSeg = p.seg; }
    cur.push(p);
  }
  const trkpt = (p) => {
    let s = `<trkpt lat="${p.lat.toFixed(7)}" lon="${p.lon.toFixed(7)}">`;
    if (p.alt != null) s += `<ele>${p.alt.toFixed(1)}</ele>`;
    s += `<time>${new Date(p.t).toISOString()}</time>`;
    if (p.spd != null || p.lean != null) {
      s += '<extensions>';
      if (p.spd != null) s += `<viraj:speed>${p.spd.toFixed(2)}</viraj:speed>`;
      if (p.lean != null) s += `<viraj:lean>${p.lean}</viraj:lean>`;
      s += '</extensions>';
    }
    return `${s}</trkpt>`;
  };
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Viraj" xmlns="http://www.topografix.com/GPX/1/1" xmlns:viraj="https://viraj.app/gpx/1">
<metadata><name>${esc(name)}</name><time>${new Date(ride.start).toISOString()}</time></metadata>
<trk><name>${esc(name)}</name>
${segs.map((s) => `<trkseg>\n${s.map(trkpt).join('\n')}\n</trkseg>`).join('\n')}
</trk>
</gpx>
`;
}

export async function shareGpx(ride, points) {
  const xml = buildGpx(ride, points);
  const d = new Date(ride.start);
  const pad = (n) => String(n).padStart(2, '0');
  const fname = `viraj-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.gpx`;
  const file = new File([xml], fname, { type: 'application/gpx+xml' });

  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: fname });
      return;
    } catch (e) {
      if (e.name === 'AbortError') return;
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = fname;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
