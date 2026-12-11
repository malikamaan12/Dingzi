import { useMemo, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { AlertCircle, CheckCircle2, Download, FileSpreadsheet, Upload } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { refreshCafe } from '@/lib/managerMenu';
import { apiRequest, queryClient } from '@/lib/queryClient';
import {
  SAMPLE_MENU_CSV_TEMPLATE,
  buildMenuCsvExport,
  parseMenuSpreadsheet,
} from '@shared/menuCsv';
import type { Category, MenuItem, PriceVariant } from '@shared/schema';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  venueSlugOrName: string;
  currency: string;
  defaultUnit: string;
  defaultPrepMins: number;
  categories: Category[];
  items: MenuItem[];
  variants: PriceVariant[];
}

function triggerCsvDownload(filename: string, csvContent: string) {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 2500);
}

export function MenuCsvImportDialog({
  open,
  onOpenChange,
  venueSlugOrName,
  currency,
  defaultUnit,
  defaultPrepMins,
  categories,
  items,
  variants,
}: Props) {
  const { toast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [rawText, setRawText] = useState('');
  const [duplicateStrategy, setDuplicateStrategy] = useState<'update_existing' | 'skip_existing'>('update_existing');

  const parsed = useMemo(() => {
    if (!rawText.trim()) return null;
    return parseMenuSpreadsheet(rawText, defaultUnit, defaultPrepMins);
  }, [rawText, defaultUnit, defaultPrepMins]);

  const importMutation = useMutation({
    mutationFn: async () => {
      if (!parsed || parsed.rows.length === 0) {
        throw new Error('Load or paste at least 1 valid menu row first.');
      }
      const res = await apiRequest('POST', '/api/hospitality/menu/import-csv', {
        duplicateStrategy,
        rows: parsed.rows.slice(0, 250),
      });
      return res.json();
    },
    onSuccess: async summary => {
      await refreshCafe('menu');
      void queryClient.invalidateQueries({ queryKey: ['/api/hospitality/dashboard'] });
      toast({
        title: `Menu CSV imported (${summary.itemsCreated} added · ${summary.itemsUpdated} updated)`,
        description:
          summary.categoriesCreated > 0
            ? `Created ${summary.categoriesCreated} new categories automatically.`
            : 'All categories matched your live menu.',
      });
      setRawText('');
      onOpenChange(false);
    },
    onError: (e: Error) => {
      toast({ title: 'Could not import CSV', description: e.message, variant: 'destructive' });
    },
  });

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      toast({ title: 'CSV file is larger than 2 MB', variant: 'destructive' });
      return;
    }
    const text = await file.text();
    setRawText(text);
    e.target.value = '';
  }

  const safePrefix =
    venueSlugOrName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'dingzi-menu';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[90dvh] overflow-y-auto rounded-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileSpreadsheet className="w-5 h-5 text-[#6236FF]" />
            <span>Bulk Menu CSV / Spreadsheet Studio</span>
          </DialogTitle>
          <DialogDescription>
            Upload a `.csv` file, paste rows straight from Excel or Google Sheets, or export your live bilingual catalog to edit prices in bulk.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* Quick Template & Export Actions */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border bg-muted/30 p-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.tsv,.txt,text/csv"
                onChange={handleFileSelect}
                className="hidden"
                data-testid="input-menu-csv-file"
              />
              <Button
                type="button"
                size="sm"
                onClick={() => fileInputRef.current?.click()}
                data-testid="button-upload-csv-file"
                className="min-h-11 rounded-xl bg-[#6236FF] hover:bg-[#4B1FE0] text-white font-semibold cursor-pointer gap-1.5"
              >
                <Upload className="w-4 h-4" />
                <span>Choose .CSV File</span>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setRawText(SAMPLE_MENU_CSV_TEMPLATE)}
                data-testid="button-load-sample-csv"
                className="min-h-11 rounded-xl cursor-pointer"
              >
                Preview Sample Rows
              </Button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => triggerCsvDownload('dingzi-menu-sample-template.csv', SAMPLE_MENU_CSV_TEMPLATE)}
                data-testid="button-download-sample-csv"
                className="min-h-11 rounded-xl cursor-pointer gap-1.5"
              >
                <Download className="w-4 h-4 text-[#6236FF]" />
                <span>Sample .CSV</span>
              </Button>
              {items.length > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    triggerCsvDownload(`${safePrefix}-menu-export.csv`, buildMenuCsvExport(categories, items, variants))
                  }
                  data-testid="button-export-live-menu-csv"
                  className="min-h-11 rounded-xl cursor-pointer gap-1.5"
                >
                  <Download className="w-4 h-4" />
                  <span>Export Live Menu ({items.length})</span>
                </Button>
              )}
            </div>
          </div>

          {/* Paste Spreadsheet Area */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold">
                Spreadsheet Data (CSV, Semicolon, or Direct Copy-Paste from Excel / Sheets)
              </span>
              {rawText && (
                <button
                  type="button"
                  onClick={() => setRawText('')}
                  className="text-muted-foreground hover:text-foreground underline cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>
            <Textarea
              rows={5}
              value={rawText}
              onChange={e => setRawText(e.target.value)}
              placeholder={`Category,CategoryAr,Name,NameAr,Price,Unit,Description\n"Signature Coffee","القهوة المختصة","Spanish Latte","سبانش لاتيه","26.00","cup","Double-shot espresso with saffron milk"`}
              data-testid="textarea-menu-csv-paste"
              className="font-mono text-xs leading-relaxed"
            />
            <p className="text-[11px] text-muted-foreground">
              Supported columns: <span className="font-mono">Category, CategoryAr, MenuGroup, Name, NameAr, Price, Discount, Unit, PrepTimeMins, Variants (Regular:22|Large:28), Tags, Allergens, Available, Description, DescriptionAr</span>. Up to 250 items per import.
            </p>
          </div>

          {/* Duplicate Strategy */}
          <div className="grid sm:grid-cols-2 gap-2.5 text-xs">
            <button
              type="button"
              onClick={() => setDuplicateStrategy('update_existing')}
              className={`p-3 rounded-2xl border-2 text-start transition-colors cursor-pointer ${
                duplicateStrategy === 'update_existing'
                  ? 'border-[#6236FF] bg-[#EFEAFF]/50 dark:bg-[#312959]'
                  : 'border-border hover:bg-muted/40'
              }`}
            >
              <strong className="block font-bold">Update Matching Items (Recommended)</strong>
              <span className="text-muted-foreground">
                Updates prices, Arabic names, descriptions, and sizes when Category + Name match.
              </span>
            </button>
            <button
              type="button"
              onClick={() => setDuplicateStrategy('skip_existing')}
              className={`p-3 rounded-2xl border-2 text-start transition-colors cursor-pointer ${
                duplicateStrategy === 'skip_existing'
                  ? 'border-[#6236FF] bg-[#EFEAFF]/50 dark:bg-[#312959]'
                  : 'border-border hover:bg-muted/40'
              }`}
            >
              <strong className="block font-bold">Skip Matching Items</strong>
              <span className="text-muted-foreground">
                Leaves existing dishes untouched and only adds brand-new items.
              </span>
            </button>
          </div>

          {/* Live Validation & Preview */}
          {parsed && (
            <div className="space-y-3 rounded-2xl border p-4 bg-card" data-testid="csv-import-preview">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge className="bg-[#EFEAFF] text-[#4B1FE0] dark:bg-[#312959] dark:text-[#C8FF42] border-0 font-mono">
                    <CheckCircle2 className="w-3.5 h-3.5 mr-1" />
                    {parsed.rows.length} Valid Items
                  </Badge>
                  <Badge variant="outline" className="font-mono">
                    {parsed.categoriesDetected.length} Categories
                  </Badge>
                  {parsed.errors.length > 0 && (
                    <Badge variant="destructive" className="font-mono">
                      <AlertCircle className="w-3.5 h-3.5 mr-1" />
                      {parsed.errors.length} Warnings
                    </Badge>
                  )}
                </div>
                {parsed.rows.length > 250 && (
                  <span className="text-xs text-[#4B1FE0] dark:text-[#C4B5FD] font-semibold">
                    First 250 rows will be imported in this batch.
                  </span>
                )}
              </div>

              {parsed.errors.length > 0 && (
                <ul className="rounded-xl bg-destructive/10 border border-destructive/25 p-3 text-xs text-destructive space-y-1 max-h-28 overflow-y-auto">
                  {parsed.errors.slice(0, 8).map((err, idx) => (
                    <li key={idx}>
                      <strong>Row {err.rowNumber}:</strong> {err.message}
                    </li>
                  ))}
                </ul>
              )}

              {parsed.rows.length > 0 && (
                <div className="overflow-x-auto max-h-52 rounded-xl border">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-muted/60 sticky top-0">
                      <tr className="border-b">
                        <th className="py-2 px-2.5">Category</th>
                        <th className="py-2 px-2.5">Item (EN / AR)</th>
                        <th className="py-2 px-2.5 text-right">Price ({currency})</th>
                        <th className="py-2 px-2.5">Sizes / Tags</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {parsed.rows.slice(0, 12).map((row, idx) => (
                        <tr key={idx}>
                          <td className="py-1.5 px-2.5">
                            <span className="font-medium">{row.category}</span>
                            {row.categoryAr && (
                              <span className="block text-[11px] text-muted-foreground" dir="rtl">
                                {row.categoryAr}
                              </span>
                            )}
                          </td>
                          <td className="py-1.5 px-2.5">
                            <strong className="font-semibold">{row.name}</strong>
                            {row.nameAr && (
                              <span className="block text-[11px] text-muted-foreground" dir="rtl">
                                {row.nameAr}
                              </span>
                            )}
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-mono font-bold">{row.price}</td>
                          <td className="py-1.5 px-2.5 text-[11px] text-muted-foreground">
                            {row.variants.length > 0
                              ? row.variants.map(v => `${v.label}:${v.price}`).join(' | ')
                              : row.tags.join(', ') || 'Standard'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              className="min-h-11 rounded-xl cursor-pointer"
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={!parsed || parsed.rows.length === 0 || importMutation.isPending}
              onClick={() => importMutation.mutate()}
              data-testid="button-confirm-csv-import"
              className="min-h-11 px-6 rounded-xl bg-[#6236FF] hover:bg-[#4B1FE0] text-white font-bold cursor-pointer gap-2"
            >
              <Upload className="w-4 h-4" />
              <span>
                {importMutation.isPending
                  ? 'Importing Menu…'
                  : `Import ${parsed?.rows.length ? Math.min(250, parsed.rows.length) : ''} Menu Items`}
              </span>
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
