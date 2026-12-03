import React, { useState, useRef, useEffect } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Edit2,
  Copy,
  MoreVertical,
  Trash2,
  Plus,
  ArrowUp,
  ArrowDown,
  Eye,
  Check,
  Layers,
  Sparkles,
  BookOpen,
  PenTool,
  LayoutTemplate,
  Pencil,
} from 'lucide-react';
import { RabItem, VolumeSourceType } from '../../types';
import { formatCurrencyIDR } from '../../calculations/decimalEngine';
import { useCurrency } from '../../context/CurrencyContext';
import { CURRENCY_DEFINITIONS } from '../../services/currencyService';
import { AddItemMode } from './SmartAddWorkItemModal';
import { getRabItemIntegrityNotice } from './rabPriceIntegrityBadge';
import { exportItemAmount } from '../../export/priceIntegrity';
import { stripChatAiPrefix } from '../../ai-tools/ezrab-ai/workItemTitle';

export interface GroupedWbsCategory {
  categoryName: string;
  codeLetter: string;
  badgeColor: { bg: string; text: string; border: string };
  items: RabItem[];
  subtotal: number;
  subtotalVolume: number;
}

interface EstimatorSpreadsheetTableProps {
  groups: GroupedWbsCategory[];
  selectedItemIds: Set<string>;
  onToggleSelectItem: (id: string, shiftKey: boolean) => void;
  onToggleSelectAll: () => void;
  isAllSelected: boolean;
  activeCell: { itemId: string; column: string } | null;
  onCellClick: (itemId: string, column: string) => void;
  editingCell: { itemId: string; column: string } | null;
  /** Lane C (C4): pesan edit tidak sah untuk sel yang sedang diedit —
      ditampilkan di sel (border merah + teks), nilai lama dipertahankan. */
  editError?: { itemId: string; column: string; message: string } | null;
  editValue: string;
  onEditValueChange: (val: string) => void;
  onStartEditing: (itemId: string, column: string, val: any) => void;
  onCommitEdit: () => void;
  onCancelEdit: () => void;
  onEditKeyDown: (e: React.KeyboardEvent, itemId: string, column: string, val: any) => void;
  collapsedCategories: Record<string, boolean>;
  onToggleCollapseCategory: (catName: string) => void;
  onOpenInspector: (item: RabItem) => void;
  onDuplicateItem: (itemId: string) => void;
  onDeleteItem: (itemId: string) => void;
  onInsertRowAbove: (item: RabItem) => void;
  onInsertRowBelow: (item: RabItem) => void;
  onContextMenu: (e: React.MouseEvent, item: RabItem) => void;
  onAddNewItem?: (mode?: AddItemMode, categoryContext?: string) => void;
  onOpenTemplates?: () => void;
  visibleColumns?: Record<string, boolean>;
  /** Nama kelompok WBS manual (customWbsGroups proyek) — dipakai untuk tombol hapus. */
  customGroupNames?: string[];
  /** Hapus kelompok kustom kosong. Hanya dipanggil untuk header kelompok kustom tanpa item. */
  onDeleteCustomGroup?: (categoryName: string) => void;
}

export const EstimatorSpreadsheetTable: React.FC<EstimatorSpreadsheetTableProps> = ({
  groups,
  selectedItemIds,
  onToggleSelectItem,
  onToggleSelectAll,
  isAllSelected,
  activeCell,
  onCellClick,
  editingCell,
  editError = null,
  editValue,
  onEditValueChange,
  onStartEditing,
  onCommitEdit,
  onCancelEdit,
  onEditKeyDown,
  collapsedCategories,
  onToggleCollapseCategory,
  onOpenInspector,
  onDuplicateItem,
  onDeleteItem,
  onInsertRowAbove,
  onInsertRowBelow,
  onContextMenu,
  onAddNewItem,
  onOpenTemplates,
  customGroupNames = [],
  onDeleteCustomGroup,
  visibleColumns = {
    no: true,
    code: true,
    description: true,
    volume: true,
    unit: true,
    unitPrice: true,
    amount: true,
    volumeSource: true,
  },
}) => {
  /* Kurs tampil global: kolom Jumlah & subtotal kelompok ikut mata uang
   * Top Bar (default IDR). Kolom Harga Satuan tetap IDR karena nilainya
   * adalah input sumber yang bisa diedit — mengedit angka hasil konversi
   * akan merusak nilai sumber. Header Jumlah menampilkan simbol aktif. */
  const { formatDisplay, displayCurrency } = useCurrency();
  const displaySymbol = CURRENCY_DEFINITIONS[displayCurrency]?.symbol ?? 'Rp';
  const [openRowMenuId, setOpenRowMenuId] = useState<string | null>(null);
  // ONE-PASS Task A: item yang detail peringatan integritas harganya
  // sedang diperluas di editor (badge parsial/peringatan → klik → detail).
  const [expandedIntegrityIds, setExpandedIntegrityIds] = useState<Set<string>>(new Set());
  const toggleIntegrityDetail = (itemId: string) =>
    setExpandedIntegrityIds((prev) => {
      const next = new Set(prev);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
  const [isMobile, setIsMobile] = useState<boolean>(() => {
    if (typeof window !== 'undefined') return window.innerWidth < 768;
    return false;
  });
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const handleResize = () => {
      setIsMobile(window.innerWidth < 768);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    if (editingCell && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editingCell]);

  // Close row menu on outside click
  useEffect(() => {
    const handleGlobalClick = () => {
      if (openRowMenuId) setOpenRowMenuId(null);
    };
    window.addEventListener('click', handleGlobalClick);
    return () => window.removeEventListener('click', handleGlobalClick);
  }, [openRowMenuId]);

  // Calculate total visible column count for colspan calculations
  const totalVisibleCols =
    1 + // Checkbox
    (visibleColumns.no !== false ? 1 : 0) +
    (visibleColumns.code !== false ? 1 : 0) +
    1 + // Description (mandatory)
    (visibleColumns.volume !== false ? 1 : 0) +
    (visibleColumns.unit !== false ? 1 : 0) +
    (visibleColumns.unitPrice !== false ? 1 : 0) +
    1 + // Amount (mandatory)
    (visibleColumns.volumeSource !== false ? 1 : 0) +
    1; // Actions

  const totalItemsAcrossGroups = groups.reduce((sum, g) => sum + g.items.length, 0);

  return (
    <div
      className="ezrab-sheet"
      style={{
        background: 'var(--ez-color-surface)',
        borderRadius: 'var(--ez-radius-control)',
        border: '1px solid var(--ez-color-border-line)',
        overflow: 'hidden',
        boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)',
        position: 'relative',
      }}
    >
      <div className="ezrab-sheet-scroll" style={{ overflowX: 'auto', width: '100%' }}>
        <table
          className="ezrab-sheet-table"
          style={{
            width: '100%',
            borderCollapse: 'collapse',
            textAlign: 'left',
            fontSize: '12.5px',
          }}
        >
          {/* TABLE HEADER */}
          <thead>
            <tr
              style={{
                background: 'var(--ez-color-surface-secondary)',
                borderBottom: '1px solid var(--ez-color-border-line)',
                color: 'var(--ez-color-text-slate)',
                fontSize: '11px',
                fontWeight: 700,
                textTransform: 'none',
                letterSpacing: '0.01em',
                userSelect: 'none',
              }}
            >
              {/* Select All Checkbox */}
              <th style={{ width: '36px', padding: '10px 8px', textAlign: 'center' }}>
                <input
                  type="checkbox"
                  checked={isAllSelected}
                  onChange={onToggleSelectAll}
                  aria-label="Pilih semua item"
                  style={{
                    width: '15px',
                    height: '15px',
                    accentColor: 'var(--ez-color-primary)',
                    cursor: 'pointer',
                  }}
                />
              </th>
              {/* No */}
              {visibleColumns.no !== false && (
                <th className="tablet-up" style={{ width: '45px', padding: '10px 8px', textAlign: 'center' }}>No</th>
              )}
              {/* Kode AHSP */}
              {visibleColumns.code !== false && (
                <th className="tablet-up" style={{ width: '110px', padding: '10px 12px' }}>Kode AHSP</th>
              )}
              {/* Uraian Pekerjaan (Wide - Mandatory) */}
              <th style={{ minWidth: '180px', padding: '10px 12px' }}>Uraian Pekerjaan</th>
              {/* Volume */}
              {visibleColumns.volume !== false && (
                <th style={{ width: '85px', padding: '10px 10px', textAlign: 'right' }}>Volume</th>
              )}
              {/* Satuan */}
              {visibleColumns.unit !== false && (
                <th style={{ width: '55px', padding: '10px 6px', textAlign: 'center' }}>Satuan</th>
              )}
              {/* Harga Satuan */}
              {visibleColumns.unitPrice !== false && (
                <th className="tablet-up" style={{ width: '130px', padding: '10px 12px', textAlign: 'right' }}>Harga Satuan (IDR, sumber)</th>
              )}
              {/* Jumlah (Mandatory) */}
              <th style={{ width: '130px', padding: '10px 12px', textAlign: 'right' }}>Jumlah ({displaySymbol})</th>
              {/* Sumber */}
              {visibleColumns.volumeSource !== false && (
                <th className="tablet-up" style={{ width: '95px', padding: '10px 8px', textAlign: 'center' }}>Sumber</th>
              )}
              {/* Aksi */}
              <th style={{ width: '90px', padding: '10px 8px', textAlign: 'center' }}>Aksi</th>
            </tr>
          </thead>

          {/* TABLE BODY */}
          <tbody>
            {groups.length === 0 || totalItemsAcrossGroups === 0 ? (
              /* Phase 22: Rich Empty State */
              <tr>
                <td colSpan={totalVisibleCols} style={{ padding: '64px 24px', textAlign: 'center' }}>
                  <div
                    style={{
                      maxWidth: '480px',
                      margin: '0 auto',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: '12px',
                    }}
                  >
                    <div
                      style={{
                        width: '56px',
                        height: '56px',
                        borderRadius: '16px',
                        background: 'var(--ez-hue-blue-bg)',
                        border: '1px solid var(--ez-hue-blue-bg-deep)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        color: 'var(--ez-color-primary)',
                      }}
                    >
                      <Layers size={28} />
                    </div>
                    <h3 style={{ fontSize: '18px', fontWeight: 800, color: 'var(--ez-color-text-primary)', margin: 0 }}>
                      Belum Ada Pekerjaan
                    </h3>
                    <p style={{ fontSize: '13px', color: 'var(--ez-color-text-muted)', lineHeight: 1.5, margin: 0 }}>
                      Mulai membangun RAB proyek Anda. Pilih salah satu cara berikut untuk menambahkan rincian pekerjaan:
                    </p>
                    <div
                      style={{
                        display: 'flex',
                        gap: '10px',
                        marginTop: '8px',
                        flexWrap: 'wrap',
                        justifyContent: 'center',
                      }}
                    >
                      {onAddNewItem && (
                        <button
                          onClick={() => onAddNewItem('ahsp')}
                          style={{
                            padding: '9px 16px',
                            borderRadius: '8px',
                            background: 'var(--ez-color-primary)',
                            color: '#FFFFFF',
                            fontSize: '12.5px',
                            fontWeight: 750,
                            border: 'none',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px',
                            boxShadow: '0 1px 3px rgba(37, 99, 235, 0.25)',
                          }}
                        >
                          <BookOpen size={14} />
                          <span>Dari AHSP</span>
                        </button>
                      )}
                      {onAddNewItem && (
                        <button
                          onClick={() => onAddNewItem('manual')}
                          style={{
                            padding: '9px 16px',
                            borderRadius: '8px',
                            background: 'var(--ez-hue-green-bg)',
                            color: 'var(--ez-hue-green-text-bright)',
                            fontSize: '12.5px',
                            fontWeight: 600,
                            border: '1px solid var(--ez-hue-green-bg-deep)',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px',
                          }}
                        >
                          <PenTool size={14} color="var(--ez-hue-green-text-bright)" />
                          <span>Manual</span>
                        </button>
                      )}
                      {onAddNewItem && (
                        <button
                          onClick={() => onAddNewItem('ai')}
                          style={{
                            padding: '9px 16px',
                            borderRadius: '8px',
                            background: 'var(--ez-hue-blue-bg)',
                            color: 'var(--ez-color-primary)',
                            fontSize: '12.5px',
                            fontWeight: 600,
                            border: '1px solid var(--ez-hue-blue-bg-deep)',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px',
                          }}
                        >
                          <Sparkles size={14} color="var(--ez-hue-blue-text)" />
                          <span>Dengan AI</span>
                        </button>
                      )}
                      {onAddNewItem && (
                        <button
                          onClick={() => onAddNewItem('template')}
                          style={{
                            padding: '9px 16px',
                            borderRadius: '8px',
                            background: 'var(--ez-hue-amber-bg)',
                            color: 'var(--ez-hue-amber-text-deep)',
                            fontSize: '12.5px',
                            fontWeight: 600,
                            border: '1px solid var(--ez-hue-amber-bg-deep)',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px',
                          }}
                        >
                          <LayoutTemplate size={14} color="var(--ez-hue-amber-text-deep)" />
                          <span>Template</span>
                        </button>
                      )}
                    </div>
                  </div>
                </td>
              </tr>
            ) : (
              groups.map((group) => {
                const isCollapsed = collapsedCategories[group.categoryName];

                return (
                  <React.Fragment key={group.categoryName}>
                    {/* WBS GROUP HEADER ROW */}
                    <tr
                      style={{
                        background: 'var(--ez-color-surface-secondary)',
                        borderTop: '1px solid var(--ez-color-border-line)',
                        borderBottom: '1px solid var(--ez-color-border-line)',
                        userSelect: 'none',
                      }}
                    >
                      {/* Checkbox Placeholder / Toggle indicator */}
                      <td
                        onClick={() => onToggleCollapseCategory(group.categoryName)}
                        style={{ textAlign: 'center', padding: '10px 12px', cursor: 'pointer' }}
                      >
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            color: 'var(--ez-color-text-muted)',
                          }}
                        >
                          {isCollapsed ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
                        </span>
                      </td>

                      {/* Group Badge Letter (A, B, C, D, E...) */}
                      {visibleColumns.no !== false && (
                        <td
                          className="tablet-up"
                          onClick={() => onToggleCollapseCategory(group.categoryName)}
                          style={{ textAlign: 'center', padding: '8px', cursor: 'pointer' }}
                        >
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              width: '22px',
                              height: '22px',
                              borderRadius: '6px',
                              fontSize: '11px',
                              fontWeight: 800,
                              background: group.badgeColor.bg,
                              color: group.badgeColor.text,
                              border: `1px solid ${group.badgeColor.border}`,
                            }}
                          >
                            {group.codeLetter}
                          </span>
                        </td>
                      )}

                      {/* Group Title & Item Count Pill */}
                      <td
                        colSpan={
                          Math.max(
                            1,
                            (visibleColumns.code !== false ? 1 : 0) +
                              1 + // description
                              (visibleColumns.volume !== false ? 1 : 0) +
                              (visibleColumns.unit !== false ? 1 : 0) +
                              (visibleColumns.unitPrice !== false ? 1 : 0)
                          )
                        }
                        onClick={() => onToggleCollapseCategory(group.categoryName)}
                        style={{ padding: '10px 12px', cursor: 'pointer' }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span style={{ fontSize: '13px', fontWeight: 750, color: 'var(--ez-color-text-primary)' }}>
                            {group.categoryName}
                          </span>
                          <span
                            style={{
                              fontSize: '11px',
                              fontWeight: 600,
                              padding: '1px 7px',
                              borderRadius: 'var(--ez-radius-pill)',
                              background: 'var(--ez-hue-blue-bg)',
                              color: 'var(--ez-color-primary)',
                              border: '1px solid var(--ez-hue-blue-bg-deep)',
                            }}
                          >
                            {group.items.length} item
                          </span>
                        </div>
                      </td>

                      {/* Group Subtotal (Right-aligned) */}
                      <td
                        style={{
                          padding: '10px 12px',
                          textAlign: 'right',
                          fontWeight: 800,
                          fontSize: '13px',
                          color: 'var(--ez-color-text-primary)',
                          fontVariantNumeric: 'tabular-nums',
                        }}
                      >
                        {formatDisplay(group.subtotal)}
                      </td>

                      {/* Source column spacer if visible */}
                      {visibleColumns.volumeSource !== false && (
                        <td className="tablet-up" style={{ padding: '8px' }} />
                      )}

                      {/* Inline + Tambah Item in this specific WBS */}
                      <td style={{ padding: '8px', textAlign: 'center' }}>
                        {onAddNewItem && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              onAddNewItem('selector', group.categoryName);
                            }}
                            title={`+ Tambah item di kelompok ${group.categoryName}`}
                            style={{
                              height: '30px',
                              padding: '0 10px',
                              borderRadius: '4px',
                              background: 'var(--ez-hue-blue-bg)',
                              border: '1px solid var(--ez-hue-blue-border)',
                              color: 'var(--ez-color-primary)',
                              fontSize: '11px',
                              fontWeight: 700,
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '3px',
                            }}
                          >
                            <Plus size={12} />
                            <span>Tambah</span>
                          </button>
                        )}
                        {/* Hapus kelompok kustom kosong (salah ketik bisa
                            dibatalkan). Kelompok berisi item tidak dapat
                            tombol ini — hapus itemnya dulu. */}
                        {onDeleteCustomGroup &&
                          group.items.length === 0 &&
                          customGroupNames.some(
                            (n) => n.trim().toLowerCase() === group.categoryName.trim().toLowerCase()
                          ) && (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                onDeleteCustomGroup(group.categoryName);
                              }}
                              title={`Hapus kelompok kosong "${group.categoryName}"`}
                              style={{
                                height: '24px',
                                padding: '0 8px',
                                marginLeft: '6px',
                                borderRadius: '4px',
                                background: 'var(--ez-color-surface)',
                                border: '1px solid var(--ez-hue-rose-border)',
                                color: 'var(--ez-hue-rose-text)',
                                fontSize: '11px',
                                fontWeight: 700,
                                cursor: 'pointer',
                              }}
                            >
                              Hapus
                            </button>
                          )}
                      </td>
                    </tr>

                    {/* GROUP ITEM ROWS (Render if not collapsed) */}
                    {!isCollapsed &&
                      group.items.map((item, index) => {
                        const isSelected = selectedItemIds.has(item.id);
                        const isRowActive = activeCell?.itemId === item.id;
                        // W1 RAB (2026-12-01): Jumlah baris memakai gerbang
                        // status yang sama dengan subtotal kelompok
                        // (exportItemAmount). Rumus lama
                        // `amount ?? totalPrice ?? volume*harga` menampilkan
                        // total basi item PRICE_UNRESOLVED (dan Rp0 untuk
                        // item belum berharga) sementara subtotal
                        // mengecualikannya — baris tidak menjumlah ke
                        // subtotalnya. null → formatDisplay menampilkan
                        // "—" (belum dihitung), bukan Rp0 senyap.
                        const itemTotal = exportItemAmount(item as any);

                        return (
                          <tr
                            key={item.id}
                            onContextMenu={(e) => onContextMenu(e, item)}
                            style={{
                              background: isSelected ? 'var(--ez-hue-blue-bg)' : isRowActive ? 'var(--ez-color-surface-secondary)' : 'var(--ez-color-surface)',
                              borderBottom: '1px solid var(--ez-color-surface-tertiary)',
                              transition: 'background 0.12s ease',
                            }}
                            onMouseEnter={(e) => {
                              if (!isSelected && !isRowActive) e.currentTarget.style.background = 'var(--ez-color-surface-secondary)';
                            }}
                            onMouseLeave={(e) => {
                              if (!isSelected && !isRowActive) e.currentTarget.style.background = 'var(--ez-color-surface)';
                            }}
                          >
                            {/* 1. Checkbox */}
                            <td style={{ textAlign: 'center', padding: '9px 12px' }}>
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={(e) => onToggleSelectItem(item.id, (e.nativeEvent as MouseEvent).shiftKey)}
                                style={{
                                  width: '14px',
                                  height: '14px',
                                  accentColor: 'var(--ez-color-primary)',
                                  cursor: 'pointer',
                                }}
                              />
                            </td>

                            {/* 2. Item Number */}
                            {visibleColumns.no !== false && (
                              <td className="tablet-up" style={{ textAlign: 'center', color: 'var(--ez-color-text-muted)', fontSize: '11.5px', padding: '9px 8px' }}>
                                {index + 1}
                              </td>
                            )}

                            {/* 3. Kode AHSP */}
                            {visibleColumns.code !== false && (
                              <td
                                className="tablet-up"
                                onClick={() => onCellClick(item.id, 'code')}
                                onDoubleClick={() => onStartEditing(item.id, 'code', item.code || item.ahspCode)}
                                style={{
                                  padding: '9px 12px',
                                  color: 'var(--ez-color-text-muted)',
                                  fontFamily: 'monospace',
                                  fontSize: '11.5px',
                                  cursor: 'text',
                                }}
                              >
                                {editingCell?.itemId === item.id && editingCell?.column === 'code' ? (
                                  <input
                                    ref={inputRef}
                                    type="text"
                                    value={editValue}
                                    onChange={(e) => onEditValueChange(e.target.value)}
                                    onKeyDown={(e) => onEditKeyDown(e, item.id, 'code', item.code)}
                                    onBlur={onCommitEdit}
                                    style={{
                                      width: '100%',
                                      padding: '2px 4px',
                                      fontSize: '11.5px',
                                      fontFamily: 'monospace',
                                      border: '1px solid #2563EB',
                                      borderRadius: '4px',
                                      outline: 'none',
                                    }}
                                  />
                                ) : (
                                  <span>{item.code || item.ahspCode || '—'}</span>
                                )}
                              </td>
                            )}

                            {/* 4. Uraian Pekerjaan */}
                            <td
                              className="ezrab-sheet-desc"
                              onClick={() => onCellClick(item.id, 'description')}
                              onDoubleClick={() => onStartEditing(item.id, 'description', item.description)}
                              style={{
                                padding: '9px 12px',
                                color: 'var(--ez-color-text-primary)',
                                fontWeight: 600,
                                fontSize: '12.5px',
                                cursor: 'text',
                              }}
                            >
                              {editingCell?.itemId === item.id && editingCell?.column === 'description' ? (
                                <input
                                  ref={inputRef}
                                  type="text"
                                  value={editValue}
                                  onChange={(e) => onEditValueChange(e.target.value)}
                                  onKeyDown={(e) => onEditKeyDown(e, item.id, 'description', item.description)}
                                  onBlur={onCommitEdit}
                                  style={{
                                    width: '100%',
                                    padding: '3px 6px',
                                    fontSize: '12.5px',
                                    border: '1px solid #2563EB',
                                    borderRadius: '4px',
                                    outline: 'none',
                                  }}
                                />
                              ) : (
                                <div>
                                  <div>{stripChatAiPrefix(item.description)}</div>
                                  {/* P1 PRICE-1: tampilkan item yang butuh verifikasi */}
                                  {(item.priceStatus === 'PRICE_UNRESOLVED' || item.verificationStatus === 'NEEDS_VERIFICATION') && (
                                    <span
                                      title={item.priceStatus === 'PRICE_UNRESOLVED' ? 'Harga satuan belum diisi — bukan Rp0. Isi harga nyata.' : 'Item ini perlu diverifikasi.'}
                                      style={{ display: 'inline-block', background: 'var(--ez-hue-amber-bg-deep)', color: 'var(--ez-hue-amber-text-dark)', padding: '1px 6px', borderRadius: '4px', fontSize: '10px', fontWeight: 600, marginTop: '3px' }}
                                    >
                                      ⚠ {item.priceStatus === 'PRICE_UNRESOLVED' ? 'Harga belum diisi' : 'Perlu verifikasi'}
                                    </span>
                                  )}
                                  {/* ONE-PASS Task A: badge integritas harga TERSIMPAN
                                      (isPartial / unresolvedComponentCount /
                                      priceValidationWarnings) + detail yang bisa
                                      diperluas — sebelumnya field ini tersimpan
                                      di item tetapi tidak tampil di editor. */}
                                  {(() => {
                                    const notice = getRabItemIntegrityNotice(item);
                                    if (!notice) return null;
                                    const expanded = expandedIntegrityIds.has(item.id);
                                    return (
                                      <div style={{ marginTop: '3px' }}>
                                        <button
                                          type="button"
                                          onClick={(e) => { e.stopPropagation(); toggleIntegrityDetail(item.id); }}
                                          title={notice.hasDetail ? 'Klik untuk melihat detail peringatan harga item ini' : notice.badgeLabel}
                                          style={{ display: 'inline-block', background: 'var(--ez-hue-amber-bg)', color: 'var(--ez-hue-amber-text-dark)', border: '1px solid var(--ez-hue-amber-text-deep)', padding: '1px 6px', borderRadius: '4px', fontSize: '10px', fontWeight: 700, cursor: 'pointer' }}
                                        >
                                          ⚠ {notice.badgeLabel}{notice.hasDetail ? (expanded ? ' ▾' : ' ▸') : ''}
                                        </button>
                                        {expanded && notice.hasDetail && (
                                          <div style={{ marginTop: '4px', background: 'var(--ez-hue-amber-bg)', border: '1px solid var(--ez-hue-amber-border)', borderRadius: '6px', padding: '6px 8px', fontSize: '10.5px', fontWeight: 400, color: 'var(--ez-hue-amber-text-dark)', lineHeight: 1.5 }}>
                                            {notice.warnings.map((w, wi) => (
                                              <div key={wi}>• {w}</div>
                                            ))}
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })()}
                                  <div
                                    className="mobile-only"
                                    style={{
                                      fontSize: '11px',
                                      color: 'var(--ez-color-text-muted)',
                                      marginTop: '3px',
                                      display: 'flex',
                                      alignItems: 'center',
                                      gap: '6px',
                                      flexWrap: 'wrap',
                                      fontWeight: 400,
                                    }}
                                  >
                                    {(item.code || item.ahspCode) && (
                                      <span style={{ fontFamily: 'monospace', background: 'var(--ez-color-surface-tertiary)', padding: '1px 4px', borderRadius: '3px' }}>
                                        {item.code || item.ahspCode}
                                      </span>
                                    )}
                                    {item.unitPrice != null ? (
                                      <span>@ Rp {item.unitPrice.toLocaleString('id-ID')}</span>
                                    ) : (
                                      <span style={{ color: 'var(--ez-hue-rose-text)', fontWeight: 600 }}>Belum ada harga</span>
                                    )}
                                    {item.volumeSource && (
                                      <span style={{ background: 'var(--ez-hue-blue-bg)', color: 'var(--ez-color-primary)', padding: '1px 4px', borderRadius: '3px', fontSize: '10px' }}>
                                        {item.volumeSource}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              )}
                            </td>

                            {/* 5. Volume */}
                            {visibleColumns.volume !== false && (
                              <td
                                // Lane C (C4): satu klik langsung masuk mode
                                // edit (fokus + teks terpilih) — klik-lalu-
                                // ketik tidak lagi hilang diam-diam seperti
                                // pola klik-aktif + klik-ganda-edit lama.
                                onClick={() => { if (!(editingCell?.itemId === item.id && editingCell?.column === 'volume')) onStartEditing(item.id, 'volume', item.volume); }}
                                onDoubleClick={() => { if (!(editingCell?.itemId === item.id && editingCell?.column === 'volume')) onStartEditing(item.id, 'volume', item.volume); }}
                                title="Klik untuk mengedit volume — ketik angka baru, Enter untuk menyimpan, Esc untuk membatalkan"
                                style={{
                                  padding: '9px 12px',
                                  textAlign: 'right',
                                  fontWeight: 700,
                                  color: 'var(--ez-color-primary)',
                                  fontVariantNumeric: 'tabular-nums',
                                  cursor: 'text',
                                }}
                              >
                                {editingCell?.itemId === item.id && editingCell?.column === 'volume' ? (
                                  <>
                                  <input
                                    ref={inputRef}
                                    type="text"
                                    inputMode="decimal"
                                    aria-invalid={editError?.itemId === item.id && editError?.column === 'volume'}
                                    title={editError?.itemId === item.id && editError?.column === 'volume' ? editError.message : undefined}
                                    value={editValue}
                                    onChange={(e) => onEditValueChange(e.target.value)}
                                    onKeyDown={(e) => onEditKeyDown(e, item.id, 'volume', item.volume)}
                                    onBlur={onCommitEdit}
                                    style={{
                                      width: '75px',
                                      padding: '2px 4px',
                                      textAlign: 'right',
                                      fontSize: '12px',
                                      border: editError?.itemId === item.id && editError?.column === 'volume' ? '1px solid #DC2626' : '1px solid #2563EB',
                                      borderRadius: '4px',
                                      outline: 'none',
                                    }}
                                  />
                                  {editError?.itemId === item.id && editError?.column === 'volume' && (
                                    <div role="alert" style={{ fontSize: '10px', color: '#DC2626', fontWeight: 600, marginTop: '3px', maxWidth: '150px', marginLeft: 'auto', lineHeight: 1.3 }}>
                                      {editError.message}
                                    </div>
                                  )}
                                  </>
                                ) : (
                                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                    {/* B4: penanda edit halus — sel volume bisa
                                        diklik lalu diketik langsung. */}
                                    <Pencil size={11} style={{ color: '#94A3B8', flexShrink: 0 }} aria-hidden />
                                    {/* W1 RAB: item warisan tersimpan bisa
                                        membawa volume null/undefined (loader
                                        tidak memvalidasi bentuk per item) —
                                        toLocaleString pada undefined melempar
                                        dan menjatuhkan seluruh spreadsheet
                                        ke boundary aplikasi. */}
                                    {(item.volume ?? 0).toLocaleString('id-ID', {
                                      maximumFractionDigits: 2,
                                    })}
                                  </span>
                                )}
                              </td>
                            )}

                            {/* 6. Satuan */}
                            {visibleColumns.unit !== false && (
                              <td
                                onClick={() => onCellClick(item.id, 'unit')}
                                onDoubleClick={() => onStartEditing(item.id, 'unit', item.unit)}
                                style={{
                                  padding: '9px 8px',
                                  textAlign: 'center',
                                  color: 'var(--ez-color-text-muted)',
                                  fontSize: '11.5px',
                                  cursor: 'text',
                                }}
                              >
                                {editingCell?.itemId === item.id && editingCell?.column === 'unit' ? (
                                  <input
                                    ref={inputRef}
                                    type="text"
                                    value={editValue}
                                    onChange={(e) => onEditValueChange(e.target.value)}
                                    onKeyDown={(e) => onEditKeyDown(e, item.id, 'unit', item.unit)}
                                    onBlur={onCommitEdit}
                                    style={{
                                      width: '45px',
                                      padding: '2px 4px',
                                      textAlign: 'center',
                                      fontSize: '11.5px',
                                      border: '1px solid #2563EB',
                                      borderRadius: '4px',
                                      outline: 'none',
                                    }}
                                  />
                                ) : (
                                  <span>{item.unit}</span>
                                )}
                              </td>
                            )}

                            {/* 7. Harga Satuan */}
                            {visibleColumns.unitPrice !== false && (
                              <td
                                className="tablet-up"
                                // Lane C (C4): sel numerik harga memakai pola
                                // klik-langsung-edit yang sama dengan volume.
                                onClick={() => { if (!(editingCell?.itemId === item.id && editingCell?.column === 'unitPrice')) onStartEditing(item.id, 'unitPrice', item.unitPrice); }}
                                onDoubleClick={() => { if (!(editingCell?.itemId === item.id && editingCell?.column === 'unitPrice')) onStartEditing(item.id, 'unitPrice', item.unitPrice); }}
                                style={{
                                  padding: '9px 12px',
                                  textAlign: 'right',
                                  fontWeight: 600,
                                  color: 'var(--ez-color-text-body)',
                                  fontVariantNumeric: 'tabular-nums',
                                  cursor: 'text',
                                }}
                              >
                                {editingCell?.itemId === item.id && editingCell?.column === 'unitPrice' ? (
                                  <>
                                  <input
                                    ref={inputRef}
                                    type="text"
                                    inputMode="numeric"
                                    aria-invalid={editError?.itemId === item.id && editError?.column === 'unitPrice'}
                                    title={editError?.itemId === item.id && editError?.column === 'unitPrice' ? editError.message : undefined}
                                    value={editValue}
                                    onChange={(e) => onEditValueChange(e.target.value)}
                                    onKeyDown={(e) => onEditKeyDown(e, item.id, 'unitPrice', item.unitPrice)}
                                    onBlur={onCommitEdit}
                                    style={{
                                      width: '100px',
                                      padding: '2px 4px',
                                      textAlign: 'right',
                                      fontSize: '12px',
                                      border: editError?.itemId === item.id && editError?.column === 'unitPrice' ? '1px solid #DC2626' : '1px solid #2563EB',
                                      borderRadius: '4px',
                                      outline: 'none',
                                    }}
                                  />
                                  {editError?.itemId === item.id && editError?.column === 'unitPrice' && (
                                    <div role="alert" style={{ fontSize: '10px', color: '#DC2626', fontWeight: 600, marginTop: '3px', maxWidth: '170px', marginLeft: 'auto', lineHeight: 1.3 }}>
                                      {editError.message}
                                    </div>
                                  )}
                                  </>
                                ) : (
                                  <span>{formatCurrencyIDR(item.unitPrice)}</span>
                                )}
                              </td>
                            )}

                            {/* 8. Jumlah / Total Harga */}
                            <td
                              style={{
                                padding: '9px 12px',
                                textAlign: 'right',
                                fontWeight: 800,
                                color: 'var(--ez-color-text-primary)',
                                fontVariantNumeric: 'tabular-nums',
                              }}
                            >
                              {formatDisplay(itemTotal)}
                            </td>

                            {/* 9. Sumber Data */}
                            {visibleColumns.volumeSource !== false && (
                              <td className="tablet-up" style={{ padding: '9px 8px', textAlign: 'center' }}>
                                <span
                                  style={{
                                    fontSize: '10.5px',
                                    fontWeight: 700,
                                    padding: '2px 6px',
                                    borderRadius: '4px',
                                    background:
                                      item.volumeSource === 'CALCULATOR'
                                        ? 'var(--ez-hue-indigo-bg-soft)'
                                        : item.volumeSource === 'MANUAL'
                                        ? 'var(--ez-hue-emerald-bg)'
                                        : 'var(--ez-hue-blue-bg)',
                                    color:
                                      item.volumeSource === 'CALCULATOR'
                                        ? 'var(--ez-hue-indigo-text)'
                                        : item.volumeSource === 'MANUAL'
                                        ? 'var(--ez-hue-green-text)'
                                        : 'var(--ez-color-primary-hover)',
                                    border:
                                      item.volumeSource === 'CALCULATOR'
                                        ? '1px solid #C7D2FE'
                                        : item.volumeSource === 'MANUAL'
                                        ? '1px solid var(--ez-hue-green-border-deep)'
                                        : '1px solid var(--ez-hue-blue-border)',
                                  }}
                                >
                                  {item.volumeSource || 'MANUAL'}
                                </span>
                              </td>
                            )}

                            {/* 10. Aksi / Menu Baris */}
                            <td style={{ textAlign: 'center', padding: '9px 8px', position: 'relative' }}>
                              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '2px' }}>
                                <button
                                  onClick={() => onOpenInspector(item)}
                                  title="Buka Analisa AHSP"
                                  style={{
                                    background: 'transparent',
                                    border: 'none',
                                    color: 'var(--ez-color-text-muted)',
                                    cursor: 'pointer',
                                    padding: '6px',
                                    borderRadius: '6px',
                                  }}
                                  onMouseEnter={(e) => (e.currentTarget.style.color = 'var(--ez-color-primary)')}
                                  onMouseLeave={(e) => (e.currentTarget.style.color = 'var(--ez-color-text-muted)')}
                                >
                                  <Eye size={14} />
                                </button>

                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setOpenRowMenuId((prev) => (prev === item.id ? null : item.id));
                                  }}
                                  title="Menu Baris"
                                  style={{
                                    background: 'transparent',
                                    border: 'none',
                                    color: 'var(--ez-color-text-muted)',
                                    cursor: 'pointer',
                                    padding: '6px',
                                    borderRadius: '6px',
                                  }}
                                  onMouseEnter={(e) => (e.currentTarget.style.color = 'var(--ez-color-primary)')}
                                  onMouseLeave={(e) => (e.currentTarget.style.color = 'var(--ez-color-text-muted)')}
                                >
                                  <MoreVertical size={14} />
                                </button>
                              </div>

                              {/* Row Menu Dropdown */}
                              {openRowMenuId === item.id && (
                                <div
                                  style={{
                                    position: 'absolute',
                                    right: '8px',
                                    top: '38px',
                                    background: 'var(--ez-color-surface)',
                                    borderRadius: '8px',
                                    border: '1px solid var(--ez-color-border-line)',
                                    boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.1)',
                                    zIndex: 50,
                                    width: '180px',
                                    padding: '4px',
                                    textAlign: 'left',
                                  }}
                                >
                                  <button
                                    onClick={() => {
                                      setOpenRowMenuId(null);
                                      onOpenInspector(item);
                                    }}
                                    style={{
                                      display: 'flex',
                                      alignItems: 'center',
                                      gap: '6px',
                                      width: '100%',
                                      padding: '6px 8px',
                                      borderRadius: '4px',
                                      border: 'none',
                                      background: 'transparent',
                                      color: 'var(--ez-color-text-body)',
                                      fontSize: '11.5px',
                                      fontWeight: 500,
                                      cursor: 'pointer',
                                    }}
                                    onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--ez-color-surface-secondary)')}
                                    onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                                  >
                                    <Eye size={12} color="var(--ez-hue-blue-text)" />
                                    <span>Buka Rincian AHSP</span>
                                  </button>

                                  <button
                                    onClick={() => {
                                      setOpenRowMenuId(null);
                                      onDuplicateItem(item.id);
                                    }}
                                    style={{
                                      display: 'flex',
                                      alignItems: 'center',
                                      gap: '6px',
                                      width: '100%',
                                      padding: '6px 8px',
                                      borderRadius: '4px',
                                      border: 'none',
                                      background: 'transparent',
                                      color: 'var(--ez-color-text-body)',
                                      fontSize: '11.5px',
                                      fontWeight: 500,
                                      cursor: 'pointer',
                                    }}
                                    onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--ez-color-surface-secondary)')}
                                    onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                                  >
                                    <Copy size={12} color="var(--ez-hue-green-text)" />
                                    <span>Duplikasi Item</span>
                                  </button>

                                  <button
                                    onClick={() => {
                                      setOpenRowMenuId(null);
                                      onInsertRowAbove(item);
                                    }}
                                    style={{
                                      display: 'flex',
                                      alignItems: 'center',
                                      gap: '6px',
                                      width: '100%',
                                      padding: '6px 8px',
                                      borderRadius: '4px',
                                      border: 'none',
                                      background: 'transparent',
                                      color: 'var(--ez-color-text-body)',
                                      fontSize: '11.5px',
                                      fontWeight: 500,
                                      cursor: 'pointer',
                                    }}
                                    onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--ez-color-surface-secondary)')}
                                    onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                                  >
                                    <ArrowUp size={12} color="var(--ez-color-text-muted)" />
                                    <span>Sisipkan di Atas</span>
                                  </button>

                                  <button
                                    onClick={() => {
                                      setOpenRowMenuId(null);
                                      onInsertRowBelow(item);
                                    }}
                                    style={{
                                      display: 'flex',
                                      alignItems: 'center',
                                      gap: '6px',
                                      width: '100%',
                                      padding: '6px 8px',
                                      borderRadius: '4px',
                                      border: 'none',
                                      background: 'transparent',
                                      color: 'var(--ez-color-text-body)',
                                      fontSize: '11.5px',
                                      fontWeight: 500,
                                      cursor: 'pointer',
                                    }}
                                    onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--ez-color-surface-secondary)')}
                                    onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                                  >
                                    <ArrowDown size={12} color="var(--ez-color-text-muted)" />
                                    <span>Sisipkan di Bawah</span>
                                  </button>

                                  <div style={{ height: '1px', background: 'var(--ez-color-surface-tertiary)', margin: '3px 0' }} />

                                  <button
                                    onClick={() => {
                                      setOpenRowMenuId(null);
                                      onDeleteItem(item.id);
                                    }}
                                    style={{
                                      display: 'flex',
                                      alignItems: 'center',
                                      gap: '6px',
                                      width: '100%',
                                      padding: '6px 8px',
                                      borderRadius: '4px',
                                      border: 'none',
                                      background: 'transparent',
                                      color: 'var(--ez-hue-rose-text)',
                                      fontSize: '11.5px',
                                      fontWeight: 600,
                                      cursor: 'pointer',
                                    }}
                                    onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--ez-hue-rose-bg)')}
                                    onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                                  >
                                    <Trash2 size={12} color="var(--ez-hue-rose-text)" />
                                    <span>Hapus Item</span>
                                  </button>
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                  </React.Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
