import type { DocumentData, DocumentDefinition, DocumentField, ValidationResult } from './types';
import { classifyDocumentFields, buildTemplateContext } from './templateEngine';
import type { DocumentSourceContext } from './documentData';
import { hasMeaningfulRkkContent, hasMeaningfulJsaContent } from '../project-data/contentChecks';

/**
 * Phase 6: Template-Specific Validation Engine
 * 
 * Validation now checks ONLY the fields that the selected template actually uses.
 * No more generic dependency blocking (e.g., "Duration missing" blocking Surat Penawaran when not used).
 */

// Document-specific required field mapping (template-driven, not generic)
const TEMPLATE_REQUIRED_FIELDS: Record<string, string[]> = {
  // Surat Penawaran - only requires essential document-specific user fields
  // recipient.position and recipient.organization are OPTIONAL per Phase 6 spec
  'offer-letter': [
    'letter.number',
    'letter.date',
    'signatory.name',
    'recipient.name',
  ],
  // Metode Pelaksanaan
  'execution-method': [
    'signatory.name',
  ],
  // BOQ - minimal requirements
  'boq': [
  ],
  // RAB - minimal requirements
  'rab': [
  ],
  // AHSP - minimal requirements
  'ahsp': [
  ],
  // RKK - requires signatory
  'rkk': [
  ],
  // JSA - requires signatory
  'jsa': [
  ],
  // Time Schedule
  'schedule': [
  ],
  // Kurva-S
  'curve-s': [
  ],
  // Default: use field definition
  'default': [],
};

/**
 * Check if a source dependency is available for the document
 */
function checkSourceDependency(
  dep: string,
  data: DocumentData,
  sourceContext?: DocumentSourceContext
): { available: boolean; label: string; missing?: string[] } {
  const lowerDep = dep.toLowerCase();

  // Source data availability checks (template-level dependencies)
  if (lowerDep === 'project' && !String(sourceContext?.master?.projectName || '').trim()) {
    return { available: false, label: 'Project Master', missing: ['projectName'] };
  }

  if (lowerDep === 'rab' && (!data.rab || data.rab.length === 0)) {
    return { available: false, label: 'Data RAB', missing: ['rab'] };
  }

  if (lowerDep === 'boq' && (!data.boq || data.boq.length === 0)) {
    return { available: false, label: 'Data BOQ', missing: [] };
  }

  if (lowerDep === 'schedule' && (!sourceContext?.scheduleTasks || sourceContext.scheduleTasks.length === 0)) {
    return { available: false, label: 'Data Schedule', missing: ['scheduleTasks'] };
  }

  if (lowerDep === 'kurva-s' || lowerDep === 'curve-s') {
    // Kurva S butuh jadwal DAN bobot rencana positif: tugas berbobot nol
    // menghasilkan kurva kosong (kurvaSHonesty NO_WEIGHTS) — dokumennya
    // tidak boleh lolos sebagai "siap ekspor".
    const tasks = sourceContext?.scheduleTasks || [];
    const points = sourceContext?.kurvaSData || [];
    const hasPositivePlan = points.some((p) => (p?.plannedWeeklyPercent || 0) > 0);
    const hasWeightedTask = tasks.some((t) => (t?.weightPercent || 0) > 0 || !!t?.rabItemId || !!t?.category);
    if (tasks.length === 0 || (!hasPositivePlan && points.length > 0) || (points.length === 0 && !hasWeightedTask)) {
      return { available: false, label: 'Data Kurva-S (requires schedule)', missing: ['scheduleTasks'] };
    }
  }

  if (lowerDep === 'ahsp' && (!sourceContext?.projectAhspItems || sourceContext.projectAhspItems.length === 0)) {
    return { available: false, label: 'Data AHSP', missing: ['projectAhspItems'] };
  }

  // m-04: baris RKK/JSA kosong (kerangka tanpa isi) TIDAK dihitung tersedia.
  if (lowerDep === 'rkk') {
    const ok =
      hasMeaningfulRkkContent((data.rkk || []) as unknown[]) ||
      hasMeaningfulRkkContent((sourceContext?.projectRkk || []) as unknown[]) ||
      hasMeaningfulRkkContent((sourceContext?.rkk || []) as unknown[]);
    if (!ok) return { available: false, label: 'Data RKK', missing: [] };
  }

  if (lowerDep === 'jsa') {
    const ok =
      hasMeaningfulJsaContent((data.jsa || []) as unknown[]) ||
      hasMeaningfulJsaContent((sourceContext?.projectJsa || []) as unknown[]) ||
      hasMeaningfulJsaContent((sourceContext?.jsa || []) as unknown[]);
    if (!ok) return { available: false, label: 'Data JSA', missing: [] };
  }

  if (lowerDep === 'personnel' && 
      (!data.personnel || data.personnel.length === 0) &&
      (!sourceContext?.projectPersonnel || sourceContext.projectPersonnel.length === 0)) {
    return { available: false, label: 'Data Personil', missing: [] };
  }

  if (lowerDep === 'equipment' && 
      (!data.equipment || data.equipment.length === 0) &&
      (!sourceContext?.projectEquipment || sourceContext.projectEquipment.length === 0)) {
    return { available: false, label: 'Data Peralatan', missing: [] };
  }

  return { available: true, label: dep };
}

/**
 * Get template-specific required fields
 */
function getTemplateRequiredFields(definition: DocumentDefinition): string[] {
  const templateFields = TEMPLATE_REQUIRED_FIELDS[definition.id] || TEMPLATE_REQUIRED_FIELDS.default;
  return templateFields.length > 0 ? templateFields : [];
}

/**
 * Phase 6 Validation: Template-Specific Field Checking
 * 
 * This replaces the old generic validation that blocked export based on
 * unrelated missing fields (e.g., "duration missing" blocking Surat Penawaran).
 */
export const validateDocument = (
  definition: DocumentDefinition,
  data: DocumentData,
  sourceContext?: DocumentSourceContext,
  userValues?: Record<string, unknown>
): ValidationResult => {
  const errors: string[] = [];
  const warnings: string[] = [];
  const errorSources: Array<{ source: string; label: string; message: string }> = [];

  // 1. Check template-specific source dependencies (not all documents need everything)
  const deps = (definition.dependencies || []).map((d) => d.toLowerCase());
  
  for (const dep of deps) {
    // Only validate dependency if this document actually uses it
    // D-04 (Audit Area D): 'kurva-s'/'curve-s' wajib ikut divalidasi —
    // sebelumnya tidak ada di daftar ini dan cek docUsesData memakai id
    // 'kurva-s' padahal id registry adalah 'curve-s', sehingga dokumen
    // Kurva-S lolos validasi tanpa jadwal sama sekali.
    const shouldValidate = [
      'project', 'rab', 'boq', 'schedule', 'ahsp',
      'rkk', 'jsa', 'personnel', 'equipment', 'kurva-s', 'curve-s',
    ].includes(dep);

    if (shouldValidate) {
      const result = checkSourceDependency(dep, data, sourceContext);
      if (!result.available) {
        // Only add error if document type actually requires this data
        const commercialDeps = ['rab', 'boq', 'ahsp', 'kurva-s'];
        const hseDeps = ['rkk', 'jsa', 'personnel', 'equipment'];
        const scheduleDeps = ['schedule', 'kurva-s'];
        
        const docUsesData = 
          (['rab', 'boq', 'ahsp'].includes(definition.id) && ['rab', 'boq'].includes(dep)) ||
          ((definition.id === 'curve-s' || definition.id === 'kurva-s') && ['schedule', 'kurva-s', 'curve-s', 'rab'].includes(dep)) ||
          (['rkk', 'jsa'].includes(definition.id) && hseDeps.includes(dep)) ||
          (definition.id === 'personnel-availability' && dep === 'personnel') ||
          (definition.id === 'equipment-availability' && dep === 'equipment') ||
          // W3-03: Daftar Alat & Personil benar-benar merender kedua daftar
          // itu, dan IBPR diturunkan dari identifikasi bahaya JSA di bawah
          // payung RKK — tanpa baris ini kedua dokumen kosong lolos gerbang
          // dan bisa diekspor berbranding tanpa isi.
          (definition.id === 'personnel-list' && ['personnel', 'equipment'].includes(dep)) ||
          (definition.id === 'ibpr' && ['jsa', 'rkk'].includes(dep)) ||
          (definition.id === 'schedule' && ['schedule'].includes(dep)) ||
          (definition.id === 'offer-letter' && ['project'].includes(dep)) ||
          (['execution-method', 'rab', 'boq'].includes(definition.id) && dep === 'project');

        if (docUsesData) {
          const message = `${result.label} ${result.missing?.join(', ') || 'belum tersedia'}`;
          errors.push(message);
          errorSources.push({ source: dep, label: result.label, message });
        }
      }
    }
  }

  // 2. Template-specific required field validation
  const requiredFieldIds = getTemplateRequiredFields(definition);
  const classification = classifyDocumentFields(definition);
  const allFields = [...classification.autoFields, ...classification.userFields, ...classification.optionalFields];

  // Check each template-required field
  for (const fieldId of requiredFieldIds) {
    const field = allFields.find(f => f.id === fieldId || f.id === fieldId.replace('.', '_'));
    
    if (field && (field.sourceType === 'USER' || field.requirementType === 'REQUIRED_USER' || !field.sourceType)) {
      // Get value from userValues
      let val = userValues?.[fieldId] ?? userValues?.[fieldId.replace('.', '_')] ?? 
                  userValues?.[fieldId.replace('.', '')] ?? '';
      
      // Also check template context if available
      const contextValue = sourceContext?.userFieldValues?.[fieldId] ?? 
                          sourceContext?.userFieldValues?.[fieldId.replace('.', '_')] ?? '';

      // Check fallback from data.company / data.project for common fields
      if (!val && !contextValue) {
        if (fieldId === 'signatory.name' || fieldId === 'signatory_name') {
          val = data.company.signatory || data.project.director || '';
        } else if (fieldId === 'signatory.position' || fieldId === 'signatory_position') {
          val = data.company.signatoryPosition || 'Direktur Utama';
        }
      }

      if (!String(val || contextValue).trim()) {
        const message = `${field.label} belum diisi`;
        errors.push(message);
        errorSources.push({ source: 'field', label: field.label, message });
      }
    }
  }

  // 3. Check fields marked as USER in classification (if no template-specific mapping)
  // An explicit template entry with an empty required list means this
  // data-derived template has no additional manual gate. Only definitions
  // without a template-specific entry use the generic field fallback.
  if (!(definition.id in TEMPLATE_REQUIRED_FIELDS)) {
    // Fallback: check classified user fields
    for (const field of classification.userFields) {
      if (field.requirementType === 'OPTIONAL') continue;
      let val = userValues?.[field.id] ?? userValues?.[field.id.replace('.', '_')] ?? '';
      if (!val && (field.id === 'signatory.name' || field.id === 'signatory_name')) {
        val = data.company.signatory || data.project.director || '';
      } else if (!val && (field.id === 'signatory.position' || field.id === 'signatory_position')) {
        val = data.company.signatoryPosition || field.defaultValue || 'Direktur Utama';
      } else if (!val && field.defaultValue) {
        val = field.defaultValue;
      }
      if (field.required && !String(val).trim()) {
        const message = `${field.label} belum diisi`;
        errors.push(message);
        errorSources.push({ source: 'field', label: field.label, message });
      }
    }
  }

  // 4. Optional asset warnings (non-blocking) - only when project data exists
  if (data.project.projectName && (!data.project.companyLogo && !data.company.logo)) {
    warnings.push('Logo perusahaan belum tersedia');
  }

  if (data.project.projectName && !data.project.director && !data.company.signatory) {
    warnings.push('Nama penandatangan belum tersedia');
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    errorSources,
  };
};

/**
 * Validate document against a specific TemplateDefinition
 */
export function validateDocumentAgainstTemplate(
  template: import('./types').TemplateDefinition | undefined,
  definition: DocumentDefinition,
  data: DocumentData,
  sourceContext?: DocumentSourceContext,
  userValues?: Record<string, unknown>
): ValidationResult {
  if (!template || !template.fields || template.fields.length === 0) {
    return validateDocument(definition, data, sourceContext, userValues);
  }

  // W3-02: template ber-field TIDAK boleh melewati cek sumber. Jalur klik
  // ekspor di DocumentWorkspace memakai fungsi ini; sebelumnya template
  // ber-field hanya diperiksa field user-nya sehingga dokumen bersumber
  // kosong (JSA/RKK/jadwal belum ada) lolos tanpa error sumber dan modal
  // routing "Lengkapi {sumber}" tidak pernah terjangkau. Gabungkan error
  // SUMBER dari validateDocument (errorSources non-'field', membawa source
  // yang benar untuk routeToFix) dengan error field template di bawah;
  // field tetap digerbangi template terpilih, bukan daftar generik.
  const base = validateDocument(definition, data, sourceContext, userValues);
  const errors: string[] = [];
  const warnings: string[] = [...base.warnings];
  const errorSources: Array<{ source: string; label: string; message: string }> = [];
  const seenMessages = new Set<string>();
  const pushError = (message: string, source: string, label: string) => {
    if (seenMessages.has(message)) return;
    seenMessages.add(message);
    errors.push(message);
    errorSources.push({ source, label, message });
  };
  for (const es of base.errorSources ?? []) {
    if (es.source === 'field') continue;
    pushError(es.message, es.source, es.label);
  }

  // Check required user fields of this template
  for (const f of template.fields) {
    if (f.type === 'REQUIRED_USER') {
      let val = userValues?.[f.id] ?? userValues?.[f.id.replace('.', '_')] ?? 
                sourceContext?.userFieldValues?.[f.id] ?? sourceContext?.userFieldValues?.[f.id.replace('.', '_')];
      
      if (!val) {
        if (f.id === 'signatory.name' || f.id === 'signatory_name') {
          val = data.company.signatory || data.project.director;
        } else if (f.id === 'signatory.position' || f.id === 'signatory_position') {
          val = data.company.signatoryPosition || f.defaultValue;
        } else if (f.defaultValue) {
          val = f.defaultValue;
        }
      }

      if (!String(val || '').trim()) {
        pushError(`${f.label} belum diisi`, 'field', f.label);
      }
    } else if (f.type === 'CONDITIONAL' && f.condition) {
      // If conditional logic applies
      const shouldCheck = userValues?.[f.condition] || sourceContext?.userFieldValues?.[f.condition];
      if (shouldCheck) {
        const val = userValues?.[f.id] ?? sourceContext?.userFieldValues?.[f.id];
        if (!String(val || '').trim()) {
          pushError(`${f.label} belum diisi`, 'field', f.label);
        }
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    errorSources,
  };
}

/**
 * Get export-ready status with specific missing fields
 */
export function getExportStatus(
  definition: DocumentDefinition,
  data: DocumentData,
  sourceContext?: DocumentSourceContext,
  userValues?: Record<string, unknown>
): { ready: boolean; missingFields: string[]; warnings: string[] } {
  const validation = validateDocument(definition, data, sourceContext, userValues);
  const classification = classifyDocumentFields(definition);
  
  // Count auto fields that have data
  const autoFields = classification.autoFields.filter(f => {
    const val = sourceContext?.master?.[f.id as keyof typeof sourceContext.master] ?? 
                sourceContext?.master?.[f.id.replace('.', '_') as keyof typeof sourceContext.master];
    return val !== undefined && val !== null && String(val).trim() !== '';
  });

  const missingFields = validation.errors.map(e => {
    const match = e.match(/([^(]+)\s+belum/);
    return match ? match[1].trim() : e;
  });

  return {
    ready: validation.valid,
    missingFields,
    warnings: validation.warnings,
  };
}

/**
 * Generate user-friendly export message
 */
export function getExportMessage(
  definition: DocumentDefinition,
  data: DocumentData,
  sourceContext?: DocumentSourceContext,
  userValues?: Record<string, unknown>
): { status: string; action: string; details: string[] } {
  const { ready, missingFields, warnings } = getExportStatus(definition, data, sourceContext, userValues);
  const classification = classifyDocumentFields(definition);

  if (ready) {
    return {
      status: 'Dokumen siap diekspor',
      action: 'export',
      details: [
        `Auto-fields: ${classification.autoFields.length} (terisi otomatis)`,
        `User-fields: ${classification.userFields.filter(f => {
          const val = userValues?.[f.id] ?? '';
          return String(val).trim() !== '';
        }).length}/${classification.userFields.length} (terisi)`,
        ...(warnings.length > 0 ? [`Perhatian: ${warnings.join('; ')}`] : []),
      ],
    };
  }

  const fillableFields = missingFields.filter(field => {
    // Check if this is a fillable user field
    return classification.userFields.some(f => 
      f.id === field || f.label.includes(field) || field.includes(f.label)
    );
  });

  return {
    status: 'Belum siap diekspor',
    action: 'fill',
    details: fillableFields.map(field => {
      const fieldDef = classification.userFields.find(f => 
        f.id === field || f.label.includes(field)
      );
      return `• ${fieldDef?.label || field}`;
    }).concat(warnings.map(w => `• [Perhatian] ${w}`)),
  };
}
