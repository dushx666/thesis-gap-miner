// D6-7 docx 导出：不引第三方库，自写 OOXML + stored（不压缩）ZIP。
//
// 为什么不用依赖：项目硬约束「零新增依赖」；docx 本质是一个 ZIP，Word 能读 stored 条目。
// 质量要求：CRC32 必须正确（否则 Word 报「文件已损坏」）、7 节齐全、无占位符、无 TODO。

// ---------------------------------------------------------------------------
// CRC32
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// ---------------------------------------------------------------------------
// stored ZIP
// ---------------------------------------------------------------------------

// 固定时间戳（2026-12-03 00:00），保证同样内容两次导出字节一致（可复现）。
const DOS_TIME = ((0 << 11) | (0 << 5) | 0) & 0xffff;
const DOS_DATE = (((2026 - 1980) << 9) | (12 << 5) | 3) & 0xffff;

function u16(n) {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n & 0xffff, 0);
  return b;
}

function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n >>> 0, 0);
  return b;
}

/**
 * 把若干 {name, data} 打成 stored ZIP。
 * @param {Array<{name:string,data:Buffer}>} files
 * @returns {Buffer}
 */
export function zipStore(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const f of files) {
    const nameBuf = Buffer.from(f.name, "utf8");
    const data = Buffer.isBuffer(f.data) ? f.data : Buffer.from(String(f.data), "utf8");
    const crc = crc32(data);
    const local = Buffer.concat([
      u32(0x04034b50),
      u16(20), // version needed
      u16(0x0800), // UTF-8 flag
      u16(0), // method: stored
      u16(DOS_TIME),
      u16(DOS_DATE),
      u32(crc),
      u32(data.length),
      u32(data.length),
      u16(nameBuf.length),
      u16(0),
      nameBuf,
    ]);
    locals.push(local, data);
    const central = Buffer.concat([
      u32(0x02014b50),
      u16(20), // version made by
      u16(20), // version needed
      u16(0x0800),
      u16(0),
      u16(DOS_TIME),
      u16(DOS_DATE),
      u32(crc),
      u32(data.length),
      u32(data.length),
      u16(nameBuf.length),
      u16(0),
      u16(0),
      u16(0),
      u16(0),
      u32(0),
      u32(offset),
      nameBuf,
    ]);
    centrals.push(central);
    offset += local.length + data.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.concat([
    u32(0x06054b50),
    u16(0),
    u16(0),
    u16(files.length),
    u16(files.length),
    u32(centralBuf.length),
    u32(offset),
    u16(0),
  ]);
  return Buffer.concat([...locals, centralBuf, eocd]);
}

// ---------------------------------------------------------------------------
// OOXML
// ---------------------------------------------------------------------------

function xmlEsc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const CONTENT_TYPES_BASE = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>`;

const HEADER_TYPE = `<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>`;

const RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`;

const DOC_RELS_BASE = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

const DOC_RELS_HEADER = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
<Relationship Id="rIdH1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>
</Relationships>`;

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="宋体"/><w:sz w:val="24"/></w:rPr></w:rPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:pPr><w:spacing w:line="360" w:lineRule="auto"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:pPr><w:jc w:val="center"/><w:spacing w:before="240" w:after="240"/></w:pPr><w:rPr><w:rFonts w:eastAsia="黑体"/><w:b/><w:sz w:val="44"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:rFonts w:eastAsia="黑体"/><w:b/><w:sz w:val="32"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="180" w:after="90"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:rFonts w:eastAsia="黑体"/><w:b/><w:sz w:val="28"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Cover"><w:name w:val="Cover"/><w:basedOn w:val="Normal"/><w:pPr><w:jc w:val="center"/><w:spacing w:before="120" w:after="120"/></w:pPr><w:rPr><w:sz w:val="28"/></w:rPr></w:style>
</w:styles>`;

// 一行段落；style 为空则用 Normal。
function para(text, style = "") {
  const pPr = style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : "";
  const parts = String(text == null ? "" : text).split("\n");
  const runs = parts
    .map((line, i) => `${i ? "<w:r><w:br/></w:r>" : ""}<w:r><w:t xml:space="preserve">${xmlEsc(line)}</w:t></w:r>`)
    .join("");
  return `<w:p>${pPr}${runs}</w:p>`;
}

function documentXml({ cover, sections, header }) {
  const body = [];
  // 封面：4 字段，空值直接跳过（不生成占位符）。
  if (cover) {
    if (cover.title) body.push(para(cover.title, "Title"));
    if (cover.subtitle) body.push(para(cover.subtitle, "Cover"));
    body.push(para(""));
    if (cover.author) body.push(para(`作者：${cover.author}`, "Cover"));
    if (cover.mentor) body.push(para(`导师：${cover.mentor}`, "Cover"));
    if (cover.date) body.push(para(cover.date, "Cover"));
    body.push(para("", "").replace("<w:p>", '<w:p><w:r><w:br w:type="page"/></w:r>'));
  }
  for (const s of sections || []) {
    if (s.heading) body.push(para(s.heading, s.level === 2 ? "Heading2" : "Heading1"));
    for (const p of s.paragraphs || []) body.push(para(p));
    for (const b of s.bullets || []) body.push(para(`· ${b}`));
  }
  // 页眉引用必须挂在 sectPr 上，且 r: 命名空间要在根节点声明。
  const hdrRef = header ? '<w:headerReference w:type="default" r:id="rIdH1"/>' : "";
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>${body.join("")}<w:sectPr>${hdrRef}<w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`;
}

// 页眉部件：单行居中，用于「未深抽·仅供参考」这类整篇警示。
function headerXml(text) {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="24"/></w:rPr><w:t xml:space="preserve">${xmlEsc(text)}</w:t></w:r></w:p></w:hdr>`;
}

const CORE = (title, author) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<dc:title>${xmlEsc(title || "")}</dc:title><dc:creator>${xmlEsc(author || "")}</dc:creator>
</cp:coreProperties>`;

const APP = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>MEM 开题工具</Application></Properties>`;

/**
 * 生成 docx 字节。
 * @param {{cover?:object, sections:Array<{heading?:string,level?:number,paragraphs?:string[],bullets?:string[]}>, title?:string, header?:string}} p
 * @returns {Buffer}
 */
export function buildDocx({ cover = null, sections = [], title = "", header = "" }) {
  const hasHeader = Boolean(String(header || "").trim());
  const files = [
    { name: "[Content_Types].xml", data: Buffer.from(hasHeader ? CONTENT_TYPES_BASE.replace("</Types>", `${HEADER_TYPE}</Types>`) : CONTENT_TYPES_BASE, "utf8") },
    { name: "_rels/.rels", data: Buffer.from(RELS, "utf8") },
    { name: "word/document.xml", data: Buffer.from(documentXml({ cover, sections, header: hasHeader ? header : "" }), "utf8") },
    { name: "word/_rels/document.xml.rels", data: Buffer.from(hasHeader ? DOC_RELS_HEADER : DOC_RELS_BASE, "utf8") },
    { name: "word/styles.xml", data: Buffer.from(STYLES, "utf8") },
    { name: "docProps/core.xml", data: Buffer.from(CORE(title || (cover && cover.title), cover && cover.author), "utf8") },
    { name: "docProps/app.xml", data: Buffer.from(APP, "utf8") },
  ];
  if (hasHeader) files.push({ name: "word/header1.xml", data: Buffer.from(headerXml(header), "utf8") });
  return zipStore(files);
}

// 导出前自检：7 节齐、占位符 0（由调用方传 guard 结果）。
// 观察清单兜底件按设计只有「观察清单」一节，用 requireAllSections:false 跳过 7 节齐的检查，
// 但仍要求无占位符——它是「内容不全」，不是「写坏了」。
export function auditSections(sections, { requireAllSections = true } = {}) {
  const problems = [];
  const required = ["研究背景", "文献格局", "缺口论证", "研究问题", "方法路径", "预期贡献", "风险与对策"];
  const heads = (sections || []).map((s) => String(s.heading || ""));
  if (requireAllSections) {
    required.forEach((r, i) => {
      if (!heads.some((h) => h.includes(r))) problems.push({ code: "DOC-SECTION", message: `缺少第 ${i + 1} 节：${r}` });
    });
  }
  const text = (sections || []).map((s) => [s.heading, ...(s.paragraphs || []), ...(s.bullets || [])].join("\n")).join("\n");
  const ph = text.match(/TODO|待补充|待实现|占位|XXX|\{\{[^}]*\}\}/g);
  if (ph) problems.push({ code: "DOC-PLACEHOLDER", message: `发现占位符 ${[...new Set(ph)].join("、")}` });
  return { pass: problems.length === 0, problems };
}
