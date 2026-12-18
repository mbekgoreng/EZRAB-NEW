/**
 * Grafik Kurva S native untuk ekspor Excel (2026-12-18).
 *
 * Akar masalah: sheet 13_Kurva_S hanya berisi tabel bobot + batang
 * in-cell (REPT); tidak ada grafik garis naik seperti menu Manajemen.
 * ExcelJS tidak punya API chart native, jadi chart OOXML (lineChart)
 * disuntikkan ke paket .xlsx sesudah ExcelJS menulis buffer, memakai
 * JSZip yang sudah menjadi dependensi langsung proyek. Seri grafik
 * menunjuk sel tabel yang sama (kolom F rencana kumulatif, kolom H
 * aktual kumulatif bila ada realisasi) sehingga grafik ikut berubah
 * bila nilai tabel diubah di Excel — bukan gambar mati.
 */
import JSZip from 'jszip';

export interface KurvaSChartSpec {
  /** Nama sheet tabel, mis. '13_Kurva_S'. */
  sheetName: string;
  /** Baris header tabel (1-based), mis. 5. */
  headerRow: number;
  /** Baris data pertama (1-based), mis. 6. */
  firstDataRow: number;
  /** Label kategori sumbu X per titik, mis. ['W1','W2',...]. */
  categories: string[];
  /** Rencana kumulatif sebagai fraksi 0..1 per titik. */
  plannedCumulative: number[];
  /** Aktual kumulatif fraksi 0..1; kosong/null bila belum ada realisasi. */
  actualCumulative?: number[] | null;
  /** Judul grafik. */
  title: string;
  /** Baris jangkar grafik (0-based) di bawah tabel. */
  anchorRow: number;
}

const CHART_NS =
  'xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" ' +
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function quotedSheet(name: string): string {
  return `'${name.replace(/'/g, "''")}'`;
}

function seriesXml(opts: {
  idx: number;
  name: string;
  colorHex: string;
  sheet: string;
  valueCol: string;
  headerRow: number;
  firstDataRow: number;
  lastDataRow: number;
  categories: string[];
  values: number[];
}): string {
  const catRef = `${opts.sheet}!$A$${opts.firstDataRow}:$A$${opts.lastDataRow}`;
  const valRef = `${opts.sheet}!$${opts.valueCol}$${opts.firstDataRow}:$${opts.valueCol}$${opts.lastDataRow}`;
  const nameRef = `${opts.sheet}!$${opts.valueCol}$${opts.headerRow}`;
  const catCache = opts.categories
    .map((c, i) => `<c:pt idx="${i}"><c:v>${esc(c)}</c:v></c:pt>`)
    .join('');
  const valCache = opts.values
    .map((v, i) => `<c:pt idx="${i}"><c:v>${Number.isFinite(v) ? v : 0}</c:v></c:pt>`)
    .join('');
  return (
    `<c:ser><c:idx val="${opts.idx}"/><c:order val="${opts.idx}"/>` +
    `<c:tx><c:strRef><c:f>${esc(nameRef)}</c:f><c:strCache><c:ptCount val="1"/>` +
    `<c:pt idx="0"><c:v>${esc(opts.name)}</c:v></c:pt></c:strCache></c:strRef></c:tx>` +
    `<c:spPr><a:ln w="28000"><a:solidFill><a:srgbClr val="${opts.colorHex}"/></a:solidFill></a:ln></c:spPr>` +
    `<c:marker><c:symbol val="circle"/><c:size val="5"/>` +
    `<c:spPr><a:solidFill><a:srgbClr val="${opts.colorHex}"/></a:solidFill>` +
    `<a:ln><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:ln></c:spPr></c:marker>` +
    `<c:cat><c:strRef><c:f>${esc(catRef)}</c:f><c:strCache><c:ptCount val="${opts.categories.length}"/>${catCache}</c:strCache></c:strRef></c:cat>` +
    `<c:val><c:numRef><c:f>${esc(valRef)}</c:f><c:numCache><c:formatCode>0%</c:formatCode>` +
    `<c:ptCount val="${opts.values.length}"/>${valCache}</c:numCache></c:numRef></c:val>` +
    `<c:smooth val="1"/></c:ser>`
  );
}

export function buildKurvaSChartXml(spec: KurvaSChartSpec): string {
  const sheet = quotedSheet(spec.sheetName);
  const lastDataRow = spec.firstDataRow + spec.categories.length - 1;
  const hasActual =
    Array.isArray(spec.actualCumulative) &&
    spec.actualCumulative.some((v) => Number.isFinite(v) && v > 0);
  const series = [
    seriesXml({
      idx: 0,
      name: 'Rencana Kumulatif',
      colorHex: '1D4ED8',
      sheet,
      valueCol: 'F',
      headerRow: spec.headerRow,
      firstDataRow: spec.firstDataRow,
      lastDataRow,
      categories: spec.categories,
      values: spec.plannedCumulative,
    }),
  ];
  if (hasActual) {
    series.push(
      seriesXml({
        idx: 1,
        name: 'Realisasi Kumulatif',
        colorHex: '10B981',
        sheet,
        valueCol: 'H',
        headerRow: spec.headerRow,
        firstDataRow: spec.firstDataRow,
        lastDataRow,
        categories: spec.categories,
        values: spec.actualCumulative as number[],
      })
    );
  }
  const titleRich =
    `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1400" b="1"/></a:pPr>` +
    `<a:r><a:rPr lang="id-ID"/><a:t>${esc(spec.title)}</a:t></a:r></a:p></c:rich></c:tx>` +
    `<c:overlay val="0"/></c:title>`;
  const axisTitle = (text: string) =>
    `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1000"/></a:pPr>` +
    `<a:r><a:rPr lang="id-ID"/><a:t>${esc(text)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>`;
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<c:chartSpace ${CHART_NS}><c:chart>${titleRich}<c:autoTitleDeleted val="0"/>` +
    `<c:plotArea><c:layout/>` +
    `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${series.join('')}` +
    `<c:marker val="1"/><c:axId val="111111111"/><c:axId val="222222222"/></c:lineChart>` +
    `<c:catAx><c:axId val="111111111"/><c:scaling><c:orientation val="minMax"/></c:scaling>` +
    `<c:delete val="0"/><c:axPos val="b"/>${axisTitle('Minggu')}` +
    `<c:crossAx val="222222222"/><c:crosses val="autoZero"/><c:auto val="1"/>` +
    `<c:lblAlgn val="ctr"/><c:lblOffset val="100"/></c:catAx>` +
    `<c:valAx><c:axId val="222222222"/><c:scaling><c:orientation val="minMax"/>` +
    `<c:min val="0"/><c:max val="1"/></c:scaling><c:delete val="0"/><c:axPos val="l"/>` +
    `<c:majorGridlines/>${axisTitle('Bobot Kumulatif (%)')}` +
    `<c:numFmt formatCode="0%" sourceLinked="0"/><c:majorUnit val="0.1"/>` +
    `<c:crossAx val="111111111"/><c:crosses val="autoZero"/></c:valAx>` +
    `</c:plotArea><c:legend><c:legendPos val="b"/><c:overlay val="0"/></c:legend>` +
    `<c:plotVisOnly val="1"/></c:chart></c:chartSpace>`
  );
}

function drawingAnchorXml(relId: string, anchorRow: number): string {
  // Jangkar twoCellAnchor: kolom A..M (0..12), tinggi ±22 baris.
  return (
    `<xdr:twoCellAnchor editAs="oneCell">` +
    `<xdr:from><xdr:col>0</xdr:col><xdr:colOff>0</xdr:colOff>` +
    `<xdr:row>${anchorRow}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>` +
    `<xdr:to><xdr:col>12</xdr:col><xdr:colOff>0</xdr:colOff>` +
    `<xdr:row>${anchorRow + 22}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>` +
    `<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr>` +
    `<xdr:cNvPr id="9901" name="Grafik Kurva S"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr>` +
    `<xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm>` +
    `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart">` +
    `<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="${relId}"/>` +
    `</a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`
  );
}

function nextRelId(relsXml: string): string {
  let max = 0;
  for (const m of relsXml.matchAll(/Id="rId(\d+)"/g)) {
    max = Math.max(max, Number(m[1]));
  }
  return `rId${max + 1}`;
}

function nextNumberedPart(zip: JSZip, folder: string, prefix: string): number {
  let max = 0;
  zip.forEach((path) => {
    const m = path.match(new RegExp(`^${folder}/${prefix}(\\d+)\\.xml$`));
    if (m) max = Math.max(max, Number(m[1]));
  });
  return max + 1;
}

/**
 * Suntikkan chart Kurva S ke buffer .xlsx hasil ExcelJS.
 * Mengembalikan buffer baru; melempar bila struktur paket tak dikenali
 * (pemanggil memutuskan fail-open agar ekspor tabel tetap terkirim).
 */
export async function injectKurvaSChart(
  buffer: Uint8Array,
  spec: KurvaSChartSpec
): Promise<Uint8Array> {
  if (spec.categories.length === 0) return buffer;
  const zip = await JSZip.loadAsync(buffer);

  // 1) Temukan berkas sheet dari nama sheet (workbook.xml + rels-nya).
  const workbookXml = await zip.file('xl/workbook.xml')?.async('string');
  const workbookRels = await zip.file('xl/_rels/workbook.xml.rels')?.async('string');
  if (!workbookXml || !workbookRels) throw new Error('workbook.xml tidak ditemukan');
  const sheetTag = [...workbookXml.matchAll(/<sheet[^>]*>/g)]
    .map((m) => m[0])
    .find((tag) => tag.includes(`name="${esc(spec.sheetName)}"`));
  const sheetRelId = sheetTag?.match(/r:id="(rId\d+)"/)?.[1];
  if (!sheetRelId) throw new Error(`sheet ${spec.sheetName} tidak ditemukan`);
  const sheetTarget = [...workbookRels.matchAll(/<Relationship[^>]*>/g)]
    .map((m) => m[0])
    .find((tag) => tag.includes(`Id="${sheetRelId}"`))
    ?.match(/Target="([^"]+)"/)?.[1];
  if (!sheetTarget) throw new Error('target sheet tidak ditemukan');
  const sheetPath = sheetTarget.startsWith('/')
    ? sheetTarget.slice(1)
    : `xl/${sheetTarget.replace(/^\.\//, '')}`;
  const sheetXml = await zip.file(sheetPath)?.async('string');
  if (!sheetXml) throw new Error(`berkas sheet ${sheetPath} tidak ditemukan`);

  // 2) Tulis chart part baru.
  const chartNum = nextNumberedPart(zip, 'xl/charts', 'chart');
  const chartPath = `xl/charts/chart${chartNum}.xml`;
  zip.file(chartPath, buildKurvaSChartXml(spec));

  // 3) Drawing: pakai yang sudah ada di sheet bila ada, selain itu buat.
  const sheetDir = sheetPath.slice(0, sheetPath.lastIndexOf('/'));
  const sheetFile = sheetPath.slice(sheetPath.lastIndexOf('/') + 1);
  const sheetRelsPath = `${sheetDir}/_rels/${sheetFile}.rels`;
  let sheetRels =
    (await zip.file(sheetRelsPath)?.async('string')) ??
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`;

  const existingDrawingRelId = sheetXml.match(/<drawing[^>]*r:id="(rId\d+)"/)?.[1];
  let drawingPath: string;
  let drawingXml: string;
  if (existingDrawingRelId) {
    const target = [...sheetRels.matchAll(/<Relationship[^>]*>/g)]
      .map((m) => m[0])
      .find((tag) => tag.includes(`Id="${existingDrawingRelId}"`))
      ?.match(/Target="([^"]+)"/)?.[1];
    if (!target) throw new Error('target drawing sheet tidak ditemukan');
    drawingPath = target.startsWith('/')
      ? target.slice(1)
      : `xl/${target.replace(/^\.\.\//, '').replace(/^\.\//, '')}`;
    const existing = await zip.file(drawingPath)?.async('string');
    if (!existing) throw new Error(`berkas drawing ${drawingPath} tidak ditemukan`);
    drawingXml = existing;
  } else {
    const drawingNum = nextNumberedPart(zip, 'xl/drawings', 'drawing');
    drawingPath = `xl/drawings/drawing${drawingNum}.xml`;
    drawingXml =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
      `<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" ` +
      `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"></xdr:wsDr>`;
    const relId = nextRelId(sheetRels);
    sheetRels = sheetRels.replace(
      '</Relationships>',
      `<Relationship Id="${relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing${drawingNum}.xml"/></Relationships>`
    );
    zip.file(sheetRelsPath, sheetRels);
    // Elemen <drawing> wajib sesudah sheetData (urutan skema worksheet).
    const drawingTag = `<drawing r:id="${relId}"/>`;
    const updatedSheet = sheetXml.includes('</sheetData>')
      ? sheetXml.replace('</sheetData>', `</sheetData>${drawingTag}`)
      : sheetXml.replace('</worksheet>', `${drawingTag}</worksheet>`);
    zip.file(sheetPath, updatedSheet);
  }

  // 4) Relasi drawing → chart + jangkar di drawing.
  const drawingDir = drawingPath.slice(0, drawingPath.lastIndexOf('/'));
  const drawingFile = drawingPath.slice(drawingPath.lastIndexOf('/') + 1);
  const drawingRelsPath = `${drawingDir}/_rels/${drawingFile}.rels`;
  let drawingRels =
    (await zip.file(drawingRelsPath)?.async('string')) ??
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`;
  const chartRelId = nextRelId(drawingRels);
  drawingRels = drawingRels.replace(
    '</Relationships>',
    `<Relationship Id="${chartRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart${chartNum}.xml"/></Relationships>`
  );
  zip.file(drawingRelsPath, drawingRels);
  zip.file(
    drawingPath,
    drawingXml.replace('</xdr:wsDr>', `${drawingAnchorXml(chartRelId, spec.anchorRow)}</xdr:wsDr>`)
  );

  // 5) Content types untuk chart (dan drawing bila baru).
  const contentTypes = await zip.file('[Content_Types].xml')?.async('string');
  if (!contentTypes) throw new Error('[Content_Types].xml tidak ditemukan');
  let updatedTypes = contentTypes;
  if (!updatedTypes.includes(`/xl/charts/chart${chartNum}.xml`)) {
    updatedTypes = updatedTypes.replace(
      '</Types>',
      `<Override PartName="/xl/charts/chart${chartNum}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/></Types>`
    );
  }
  const drawingPart = `/${drawingPath}`;
  if (!updatedTypes.includes(drawingPart)) {
    updatedTypes = updatedTypes.replace(
      '</Types>',
      `<Override PartName="${drawingPart}" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>`
    );
  }
  zip.file('[Content_Types].xml', updatedTypes);

  const out = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  return new Uint8Array(out);
}
