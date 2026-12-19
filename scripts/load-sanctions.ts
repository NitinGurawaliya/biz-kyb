// Load OFAC SDN CSV and UN consolidated XML into the Sanction table.
// Usage: npx tsx scripts/load-sanctions.ts [--dir data]
import fs from 'node:fs';
import path from 'node:path';
import * as cheerio from 'cheerio';
import type { AnyNode } from "domhandler";

export interface SanctionRow {
  list: 'OFAC_SDN' | 'UN';
  sourceId: string | null;
  name: string;
  type: string | null;
  country: string | null;
  program: string | null;
}

/** Minimal CSV parser: handles quoted fields, escaped quotes and commas inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((f) => f.length > 0)) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.length > 0)) rows.push(row);
  return rows;
}

const clean = (v?: string): string | null => {
  const t = (v ?? '').trim();
  return !t || t === '-0-' ? null : t;
};

/** OFAC SDN: ent_num, SDN_Name, SDN_Type, Program, Title, ... Remarks; no header row. */
export function parseSdnCsv(text: string): SanctionRow[] {
  const out: SanctionRow[] = [];
  for (const r of parseCsv(text)) {
    const name = clean(r[1]);
    if (!name) continue;
    const sourceId = clean(r[0]);
    const type = (clean(r[2]) ?? 'entity').toLowerCase();
    const program = clean(r[3]);
    const remarks = r[11] ?? '';
    // Aliases are listed in Remarks as "a.k.a. 'NAME'"; take them as separate rows.
    const names = [name];
    for (const m of remarks.matchAll(/a\.k\.a\.\s+'([^']+)'/gi)) names.push(m[1].trim());
    const nat = /nationality\s+([A-Za-z ]+?)(?:;|$)/i.exec(remarks)?.[1]?.trim() ?? null;
    for (const n of new Set(names)) {
      out.push({ list: 'OFAC_SDN', sourceId, name: n, type, country: nat, program });
    }
  }
  return out;
}

/** UN consolidated list XML. */
export function parseUnXml(text: string): SanctionRow[] {
  const $ = cheerio.load(text, { xmlMode: true });
  const out: SanctionRow[] = [];
  const t = (el: cheerio.Cheerio<AnyNode>, sel: string) => el.children(sel).first().text().trim();
  $('INDIVIDUALS > INDIVIDUAL').each((_, el) => {
    const e = $(el);
    const name = ['FIRST_NAME', 'SECOND_NAME', 'THIRD_NAME', 'FOURTH_NAME'].map((s) => t(e, s)).filter(Boolean).join(' ');
    const sourceId = t(e, 'DATAID') || null;
    const country = e.find('NATIONALITY > VALUE').first().text().trim() || null;
    const program = t(e, 'UN_LIST_TYPE') || null;
    const names = new Set<string>();
    if (name) names.add(name);
    e.children('INDIVIDUAL_ALIAS').each((__, a) => {
      const n = t($(a), 'ALIAS_NAME');
      if (n) names.add(n);
    });
    for (const n of names) out.push({ list: 'UN', sourceId, name: n, type: 'individual', country, program });
  });
  $('ENTITIES > ENTITY').each((_, el) => {
    const e = $(el);
    const name = t(e, 'FIRST_NAME');
    const sourceId = t(e, 'DATAID') || null;
    const country = e.find('ENTITY_ADDRESS > COUNTRY').first().text().trim() || null;
    const program = t(e, 'UN_LIST_TYPE') || null;
    const names = new Set<string>();
    if (name) names.add(name);
    e.children('ENTITY_ALIAS').each((__, a) => {
      const n = t($(a), 'ALIAS_NAME');
      if (n) names.add(n);
    });
    for (const n of names) out.push({ list: 'UN', sourceId, name: n, type: 'entity', country, program });
  });
  return out;
}

const BATCH = 1000;

export interface SanctionDb {
  sanction: {
    deleteMany(args: { where: { list: string } }): Promise<unknown>;
    createMany(args: { data: SanctionRow[] }): Promise<unknown>;
  };
}

export async function replaceList(db: SanctionDb, list: string, rows: SanctionRow[]): Promise<number> {
  await db.sanction.deleteMany({ where: { list } });
  for (let i = 0; i < rows.length; i += BATCH) {
    await db.sanction.createMany({ data: rows.slice(i, i + BATCH) });
  }
  return rows.length;
}

export async function loadSanctions(db: SanctionDb, dir: string, log: (s: string) => void = console.log) {
  const counts = { OFAC_SDN: 0, UN: 0 };
  const sdn = path.join(dir, 'sdn.csv');
  const un = path.join(dir, 'un_consolidated.xml');
  if (fs.existsSync(sdn)) {
    counts.OFAC_SDN = await replaceList(db, 'OFAC_SDN', parseSdnCsv(fs.readFileSync(sdn, 'utf8')));
  } else log(`missing: ${dir}/sdn.csv`);
  if (fs.existsSync(un)) {
    counts.UN = await replaceList(db, 'UN', parseUnXml(fs.readFileSync(un, 'utf8')));
  } else log(`missing: ${dir}/un_consolidated.xml`);
  log(`loaded OFAC_SDN=${counts.OFAC_SDN} UN=${counts.UN}`);
  return counts;
}

async function main() {
  const { config } = await import('dotenv');
  config({ path: '.env.local' });
  const i = process.argv.indexOf('--dir');
  const dir = i >= 0 ? process.argv[i + 1] : 'data';
  const { prisma } = await import('../lib/db');
  try {
    await loadSanctions(prisma as unknown as SanctionDb, dir);
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1] && /load-sanctions\.[tj]s$/.test(process.argv[1])) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : 'load failed');
    process.exit(1);
  });
}
