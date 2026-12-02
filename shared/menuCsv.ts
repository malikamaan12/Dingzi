import { z } from 'zod';
import { CATEGORY_MENU_GROUPS, type CategoryMenuGroupSetting } from './venueConfig';
import type { Category, MenuItem, PriceVariant } from './schema';

export interface ParsedCsvVariant {
  label: string;
  labelAr?: string;
  price: string;
}

export const csvMenuRowSchema = z
  .object({
    category: z.string().trim().min(1).max(100),
    categoryAr: z.string().trim().max(100).optional().nullable(),
    menuGroup: z.enum(CATEGORY_MENU_GROUPS).default('auto'),
    name: z.string().trim().min(1).max(150),
    nameAr: z.string().trim().max(150).optional().nullable(),
    price: z
      .string()
      .refine(v => /^\d+(?:\.\d{1,2})?$/.test(v) && Number(v) >= 0 && Number(v) <= 99999999.99, 'Invalid price'),
    discount: z
      .string()
      .default('0')
      .refine(v => /^\d+(?:\.\d{1,2})?$/.test(v) && Number(v) >= 0 && Number(v) <= 100, 'Invalid discount'),
    unit: z.string().trim().min(1).max(30).default('serving'),
    description: z.string().trim().max(600).optional().nullable(),
    descriptionAr: z.string().trim().max(600).optional().nullable(),
    prepTimeMins: z.number().int().min(1).max(180).default(10),
    tags: z.array(z.string().trim().min(1).max(40)).max(16).default([]),
    allergenTags: z.array(z.string().trim().min(1).max(40)).max(16).default([]),
    variants: z
      .array(
        z
          .object({
            label: z.string().trim().min(1).max(60),
            labelAr: z.string().trim().max(60).optional(),
            price: z
              .string()
              .refine(v => /^\d+(?:\.\d{1,2})?$/.test(v) && Number(v) >= 0 && Number(v) <= 99999999.99),
          })
          .strict(),
      )
      .max(3)
      .default([]),
    isAvailable: z.boolean().default(true),
  })
  .strict();

export type CsvMenuRow = z.infer<typeof csvMenuRowSchema>;

export interface ParsedMenuSpreadsheetResult {
  rows: CsvMenuRow[];
  errors: { rowNumber: number; message: string }[];
  categoriesDetected: string[];
}

function detectDelimiter(headerLine: string): ',' | '\t' | ';' {
  const tabs = (headerLine.match(/\t/g) || []).length;
  const commas = (headerLine.match(/,/g) || []).length;
  const semis = (headerLine.match(/;/g) || []).length;
  if (tabs >= 2 && tabs >= commas) return '\t';
  if (semis > commas && semis >= 2) return ';';
  return ',';
}

export function splitDelimitedRecords(rawText: string, delimiter: ',' | '\t' | ';'): string[][] {
  const cleaned = rawText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const records: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          currentField += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      currentRow.push(currentField.trim());
      currentField = '';
    } else if (ch === '\n') {
      currentRow.push(currentField.trim());
      if (currentRow.some(cell => cell.length > 0)) {
        records.push(currentRow);
      }
      currentRow = [];
      currentField = '';
    } else {
      currentField += ch;
    }
  }

  currentRow.push(currentField.trim());
  if (currentRow.some(cell => cell.length > 0)) {
    records.push(currentRow);
  }
  return records;
}

function normalizeHeaderKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\s()-]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

const HEADER_MAP: Record<string, string> = {
  category: 'category',
  category_en: 'category',
  section: 'category',
  menu_category: 'category',
  categoryar: 'categoryAr',
  category_ar: 'categoryAr',
  arabic_category: 'categoryAr',
  القسم: 'categoryAr',

  menugroup: 'menuGroup',
  menu_group: 'menuGroup',
  group: 'menuGroup',

  name: 'name',
  name_en: 'name',
  item: 'name',
  item_name: 'name',
  dish: 'name',
  title: 'name',

  namear: 'nameAr',
  name_ar: 'nameAr',
  arabic_name: 'nameAr',
  item_ar: 'nameAr',
  الاسم: 'nameAr',

  price: 'price',
  base_price: 'price',
  amount: 'price',
  السعر: 'price',

  discount: 'discount',
  discount_pct: 'discount',
  discount_percent: 'discount',
  'discount_%': 'discount',

  unit: 'unit',
  serving_unit: 'unit',

  description: 'description',
  description_en: 'description',
  desc: 'description',
  details: 'description',

  descriptionar: 'descriptionAr',
  description_ar: 'descriptionAr',
  arabic_description: 'descriptionAr',
  الوصف: 'descriptionAr',

  preptimemins: 'prepTimeMins',
  prep_time_mins: 'prepTimeMins',
  prep_mins: 'prepTimeMins',
  prep: 'prepTimeMins',

  tags: 'tags',
  dietary: 'tags',
  dietary_tags: 'tags',

  allergens: 'allergenTags',
  allergen_tags: 'allergenTags',

  variants: 'variants',
  sizes: 'variants',
  options: 'variants',

  available: 'isAvailable',
  is_available: 'isAvailable',
  visible: 'isAvailable',
};

function parseMoneyCell(raw: string | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[^\d.]/g, '').trim();
  if (!cleaned || !Number.isFinite(Number(cleaned))) return null;
  return Number(cleaned).toFixed(2);
}

function parseListCell(raw: string | undefined): string[] {
  if (!raw) return [];
  return Array.from(
    new Set(
      raw
        .split(/[;|,]/g)
        .map(s => s.trim())
        .filter(Boolean)
        .slice(0, 16),
    ),
  );
}

function parseVariantsCell(raw: string | undefined): ParsedCsvVariant[] {
  if (!raw || !raw.trim()) return [];
  const parts = raw
    .split(/[|;]/g)
    .map(p => p.trim())
    .filter(Boolean)
    .slice(0, 3);
  const parsed: ParsedCsvVariant[] = [];
  for (const part of parts) {
    const match = part.match(/^([^:=]+)[:=]\s*([\d.]+)$/);
    if (!match) continue;
    const labelSegs = match[1].split('/').map(s => s.trim());
    const money = parseMoneyCell(match[2]);
    if (!labelSegs[0] || !money) continue;
    parsed.push({
      label: labelSegs[0].slice(0, 60),
      ...(labelSegs[1] ? { labelAr: labelSegs[1].slice(0, 60) } : {}),
      price: money,
    });
  }
  return parsed;
}

export function parseMenuSpreadsheet(
  rawText: string,
  defaultUnit = 'serving',
  defaultPrepMins = 10,
): ParsedMenuSpreadsheetResult {
  const firstNewline = rawText.indexOf('\n');
  const firstLine = (firstNewline >= 0 ? rawText.slice(0, firstNewline) : rawText).replace(/^\uFEFF/, '');
  const delimiter = detectDelimiter(firstLine);
  const records = splitDelimitedRecords(rawText, delimiter);

  if (records.length < 2) {
    return {
      rows: [],
      errors: [{ rowNumber: 1, message: 'Provide a header row and at least one menu item row.' }],
      categoriesDetected: [],
    };
  }

  const headerCells = records[0].map(cell => HEADER_MAP[normalizeHeaderKey(cell)] || normalizeHeaderKey(cell));
  if (!headerCells.includes('name') || !headerCells.includes('price')) {
    return {
      rows: [],
      errors: [
        {
          rowNumber: 1,
          message: 'Header row must include at least Category, Name, and Price columns.',
        },
      ],
      categoriesDetected: [],
    };
  }

  const rows: CsvMenuRow[] = [];
  const errors: { rowNumber: number; message: string }[] = [];
  const categorySet = new Set<string>();

  for (let idx = 1; idx < records.length; idx++) {
    const cells = records[idx];
    const rowNumber = idx + 1;
    const mapped: Record<string, string> = {};
    for (let c = 0; c < headerCells.length; c++) {
      mapped[headerCells[c]] = (cells[c] || '').trim();
    }

    const name = mapped.name || '';
    if (!name) {
      errors.push({ rowNumber, message: 'Missing item Name.' });
      continue;
    }

    const variants = parseVariantsCell(mapped.variants);
    const price = parseMoneyCell(mapped.price) || (variants[0]?.price ?? null);
    if (!price) {
      errors.push({ rowNumber, message: `Invalid or missing Price for "${name}".` });
      continue;
    }

    const category = mapped.category || 'Featured Menu';
    const rawGroup = (mapped.menuGroup || 'auto').toLowerCase() as CategoryMenuGroupSetting;
    const menuGroup: CategoryMenuGroupSetting = (CATEGORY_MENU_GROUPS as readonly string[]).includes(rawGroup)
      ? rawGroup
      : 'auto';

    const discountNum = mapped.discount ? Number(mapped.discount.replace(/[^\d.]/g, '')) : 0;
    const discount =
      Number.isFinite(discountNum) && discountNum >= 0 && discountNum <= 100
        ? String(Number(discountNum.toFixed(2)))
        : '0';

    const prepNum = mapped.prepTimeMins ? parseInt(mapped.prepTimeMins, 10) : defaultPrepMins;
    const prepTimeMins = Number.isFinite(prepNum) ? Math.max(1, Math.min(180, prepNum)) : defaultPrepMins;

    const availRaw = (mapped.isAvailable || 'true').toLowerCase();
    const isAvailable = !['false', '0', 'no', 'hidden', 'sold_out'].includes(availRaw);

    const validated = csvMenuRowSchema.safeParse({
      category,
      categoryAr: mapped.categoryAr || null,
      menuGroup,
      name,
      nameAr: mapped.nameAr || null,
      price,
      discount,
      unit: mapped.unit || defaultUnit,
      description: mapped.description || null,
      descriptionAr: mapped.descriptionAr || null,
      prepTimeMins,
      tags: parseListCell(mapped.tags),
      allergenTags: parseListCell(mapped.allergenTags),
      variants,
      isAvailable,
    });

    if (!validated.success) {
      errors.push({
        rowNumber,
        message: `${name}: ${validated.error.issues[0]?.message || 'Invalid row values'}`,
      });
      continue;
    }

    categorySet.add(validated.data.category);
    rows.push(validated.data);
  }

  return {
    rows,
    errors,
    categoriesDetected: Array.from(categorySet),
  };
}

function sanitizeSpreadsheetCell(value: unknown): string {
  const str = String(value ?? '').replace(/\r?\n/g, ' ').trim();
  const safe = /^[=+\-@]/.test(str) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function buildMenuCsvExport(
  categories: Category[],
  items: MenuItem[],
  variants: PriceVariant[],
): string {
  const catMap = new Map(categories.map(c => [c.id, c]));
  const variantsByItem = new Map<string, PriceVariant[]>();
  for (const v of variants) {
    variantsByItem.set(v.menuItemId, [...(variantsByItem.get(v.menuItemId) || []), v]);
  }

  const header = [
    'Category',
    'CategoryAr',
    'MenuGroup',
    'Name',
    'NameAr',
    'Price',
    'Discount',
    'Unit',
    'PrepTimeMins',
    'Variants',
    'Tags',
    'Allergens',
    'Available',
    'Description',
    'DescriptionAr',
  ];

  const sortedItems = [...items].sort((a, b) => {
    const ca = catMap.get(a.categoryId)?.order ?? 0;
    const cb = catMap.get(b.categoryId)?.order ?? 0;
    return ca - cb || a.order - b.order;
  });

  const lines = sortedItems.map(item => {
    const cat = catMap.get(item.categoryId);
    const itemVars = (variantsByItem.get(item.id) || []).sort((a, b) => a.order - b.order);
    const variantsStr = itemVars
      .map(v => `${v.label}${v.labelAr ? `/${v.labelAr}` : ''}:${Number(v.price).toFixed(2)}`)
      .join('|');

    return [
      cat?.title || 'Menu',
      cat?.titleAr || '',
      cat?.menuGroup || 'auto',
      item.name,
      item.nameAr || '',
      Number(item.price).toFixed(2),
      Number(item.discount || 0) > 0 ? String(Number(item.discount)) : '0',
      item.unit || 'serving',
      String(item.prepTimeMins || 10),
      variantsStr,
      (item.tags || []).join(';'),
      (item.allergenTags || []).join(';'),
      item.isAvailable ? 'true' : 'false',
      item.description || '',
      item.descriptionAr || '',
    ]
      .map(sanitizeSpreadsheetCell)
      .join(',');
  });

  return `\uFEFF${[header.join(','), ...lines].join('\n')}`;
}

export const SAMPLE_MENU_CSV_TEMPLATE = `\uFEFFCategory,CategoryAr,MenuGroup,Name,NameAr,Price,Discount,Unit,PrepTimeMins,Variants,Tags,Allergens,Available,Description,DescriptionAr
"Signature Coffee","القهوة المختصة","drinks","Spanish Saffron Latte","سبانش لاتيه بالزعفران","26.00","0","cup","4","Regular/عادي:26.00|Large/كبير:31.00","Bestseller","Dairy","true","Double-shot espresso over velvety saffron milk.","دبل شوت إسبريسو مع حليب مخملي بالزعفران."
"Signature Coffee","القهوة المختصة","drinks","Iced Matcha Cloud","ماتشا كلاود مثلج","29.00","0","cup","4","","New;Vegetarian","Dairy","true","Ceremonial Uji matcha whisked over cold vanilla foam.","ماتشا أوجي الفاخرة مع رغوة الفانيليا الباردة."
"Artisanal Bakery","المخبوزات الحرفية","food","Zaatar & Labneh Croissant","كرواسون الزعتر واللبنة","28.00","0","piece","6","","Bestseller;Vegetarian","Gluten;Dairy;Sesame","true","French butter croissant filled with strained labneh and wild thyme.","كرواسون الزبدة الفرنسية محشو باللبنة والزعتر البري."
"Artisanal Bakery","المخبوزات الحرفية","food","Truffle Scrambled Brioche","بريوش البيض بالكمأة","44.00","0","plate","9","","Vegetarian","Gluten;Dairy;Eggs","true","Soft organic eggs, aged cheddar, and black truffle on brioche.","بيض عضوي مخفوق مع جبن الشيدر والكمأة على البريوش."
"Desserts","الحلويات","sweets","San Sebastian Cheesecake","تشيزكيك سان سيباستيان","36.00","10","slice","4","","Bestseller","Dairy;Eggs;Gluten","true","Caramelized Basque cheesecake with warm dark chocolate pour.","تشيزكيك مخبوز بقشرة مكرملة مع صوص الشوكولاتة الدافئ."`;
