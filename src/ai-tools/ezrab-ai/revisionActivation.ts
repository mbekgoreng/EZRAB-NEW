/**
 * revisionActivation.ts — Sisa 3 (2026-12-03, cacat live Push #20):
 * aktivasi revisi Gate 3 mentok bila tidak ada proyek aktif.
 *
 * Bukti live: draft chat dibuat tanpa proyek terpilih (draft tak
 * terikat, §4.5 — ensurer mengembalikan null, draft hanya hidup di
 * slot memori + registry percakapan); pratinjau revisi terbentuk,
 * tetapi klik aktivasi menjawab "Tidak ada proyek aktif — revisi
 * tidak dapat diaktifkan." — jalan buntu tanpa jalan keluar.
 * Sesudah proyek dibuat/dipilih manual, aktivasi sukses.
 *
 * Perilaku benar (konsisten finalisasi DED yang membuat proyek
 * "Gambar_Kerja" sesudah klik Finalisasi): aktivasi yang SUDAH
 * melewati gerbang konfirmasi eksplisit (authorizeRevisionActivation
 * — pratinjau menunggu konfirmasi di percakapan ini) menyelesaikan
 * proyeknya sendiri:
 * 1. Proyek pemilik draft yang jelas (pratinjau terikat proyek /
 *    registry percakapan / slot draft) yang record draft-nya cocok
 *    dengan pratinjau → aktivasi di proyek itu, walau bukan proyek
 *    aktif saat klik.
 * 2. Proyek aktif tanpa record draft apa pun + draft dasar pratinjau
 *    tersedia → draft dasar dipersistenkan ke proyek aktif itu lalu
 *    diaktifkan (perilaku proyek-aktif lama, tanpa menimpa record
 *    draft lain).
 * 3. Selain itu → proyek BARU dibuat untuk draft ini (nama dari
 *    judul draft, pola tempProject §4.5), draft dasar dipersistenkan
 *    ke proyek baru, lalu revisi diaktifkan di sana. Pesan aktivasi
 *    menyatakan pembuatan itu terbuka.
 *
 * Pembuatan proyek di sini adalah bagian dari aksi konfirmasi yang
 * sama (klik "Aktifkan revisi" / afirmasi sesudah pratinjau tampil /
 * tombol panel Review) — BUKAN mutasi otonom: pemanggil (view)
 * memanggil modul ini HANYA sesudah gerbang
 * authorizeRevisionActivation lolos. Tanpa pratinjau menunggu,
 * gerbang menolak sebelum modul ini disentuh dan tidak ada proyek
 * yang dibuat (guard ronde 3 utuh).
 *
 * activateRevision (draftRevision.ts) tetap satu-satunya penulis
 * versi baru: validasi payload (stale/idempotent/BLOCKED) + jejak
 * draft-versions berjalan persis seperti sebelumnya. Modul ini
 * hanya menyelesaikan proyek tujuan + mempersistenkan draft dasar
 * bila record-nya belum ada (draft tak terikat tidak pernah
 * dipersistenkan — persistActiveDraft butuh proyek).
 */
import { activateRevision, type ActivationResult, type RevisionPreview } from './draftRevision';
import { peekPersistedDraft, saveDraft } from './draftPersistence';
import { tempProjectNameForDraft } from './tempProject';
import type { UniversalDraft } from './universalRab';

export interface RevisionActivationProjectRef {
  id: string;
  name: string;
}

export interface RevisionActivationDeps {
  /** Proyek aktif saat aktivasi diklik (effProject view) atau null. */
  activeProject: RevisionActivationProjectRef | null;
  /** Daftar proyek yang ada (konteks) — proyek pemilik harus ada di sini. */
  projects: ReadonlyArray<RevisionActivationProjectRef>;
  /** projectId registry percakapan pemilik draft (conversationDraft) atau null. */
  conversationProjectId: string | null;
  /** projectId slot draft universal (getLastUniversalDraftProjectId) atau null. */
  slotProjectId: string | null;
  /**
   * Draft dasar pratinjau (versi baseVersion, id = pending.draftId) —
   * dari registry percakapan / slot. Dipakai hanya bila record draft
   * tujuan belum ada; divalidasi id + versi sebelum dipakai.
   */
  baseDraft: UniversalDraft | null;
  /**
   * Buat proyek untuk draft ini (view: createProjectForUnboundTransfer
   * — createProject konteks + migrasi percakapan). Mengembalikan null
   * bila pembuatan gagal.
   */
  createProjectForDraft: (name: string, draftTitle: string | null | undefined) => RevisionActivationProjectRef | null;
}

export type RevisionActivationOutcome =
  | {
      ok: true;
      activation: Extract<ActivationResult, { ok: true }>;
      project: RevisionActivationProjectRef;
      /** true bila proyek dibuat oleh aktivasi ini (dinyatakan di pesan). */
      created: boolean;
      /** Kalimat proyek untuk pesan aktivasi (menyebut proyek dipakai/dibuat). */
      projectNote: string;
    }
  | {
      ok: false;
      /** Hasil activateRevision bila aktivasi sempat dicoba (stale/BLOCKED/gagal simpan). */
      activation: Extract<ActivationResult, { ok: false }> | null;
      /** Proyek tujuan bila sempat teresolusi (mis. aktivasi stale di proyek pemilik). */
      project: RevisionActivationProjectRef | null;
      created: boolean;
      /** Pesan jujur siap tampil (selalu menyebut langkah berikutnya). */
      message: string;
    };

const isUsableBaseDraft = (draft: UniversalDraft | null, pending: RevisionPreview): draft is UniversalDraft =>
  draft != null && draft.id === pending.draftId && draft.version === pending.baseVersion;

const findProject = (
  deps: RevisionActivationDeps,
  projectId: string,
): RevisionActivationProjectRef | null => {
  const found = deps.projects.find((p) => p.id === projectId);
  if (found) return { id: found.id, name: found.name };
  if (deps.activeProject && deps.activeProject.id === projectId) {
    return { id: deps.activeProject.id, name: deps.activeProject.name };
  }
  return null;
};

/**
 * Selesaikan proyek tujuan aktivasi lalu aktifkan revisi di sana.
 * Sinkron penuh (createProject konteks sinkron, saveDraft +
 * activateRevision sinkron) — tidak ada jendela interleaving antara
 * persist draft dasar dan aktivasi.
 */
export function activateRevisionResolvingProject(
  deps: RevisionActivationDeps,
  pending: RevisionPreview,
): RevisionActivationOutcome {
  // 1) Proyek pemilik draft yang jelas: record draft-nya cocok
  //    dengan pratinjau (draftId sama). Urutan: ikatan pratinjau →
  //    registry percakapan → slot draft → proyek aktif.
  const ownerIds: string[] = [];
  for (const id of [pending.projectId, deps.conversationProjectId, deps.slotProjectId, deps.activeProject?.id ?? null]) {
    if (id && !ownerIds.includes(id)) ownerIds.push(id);
  }
  for (const ownerId of ownerIds) {
    const project = findProject(deps, ownerId);
    if (!project) continue;
    if (peekPersistedDraft(ownerId)?.draftId === pending.draftId) {
      const activation = activateRevision(ownerId, pending);
      if (activation.ok) {
        return {
          ok: true,
          activation,
          project,
          created: false,
          projectNote: `Revisi diaktifkan di proyek "${project.name}".`,
        };
      }
      return { ok: false, activation, project, created: false, message: activation.message };
    }
  }

  // 2) Proyek aktif tanpa record draft apa pun: persistenkan draft
  //    dasar ke proyek aktif itu (tidak menimpa record draft lain —
  //    record berbeda draftId TIDAK disentuh; kasus itu jatuh ke
  //    pembuatan proyek baru di bawah).
  if (
    deps.activeProject &&
    peekPersistedDraft(deps.activeProject.id) == null &&
    isUsableBaseDraft(deps.baseDraft, pending)
  ) {
    const project = { id: deps.activeProject.id, name: deps.activeProject.name };
    const saved = saveDraft({ draft: deps.baseDraft, projectId: project.id, savedBy: 'manual' });
    if (!saved.ok) {
      return {
        ok: false,
        activation: null,
        project,
        created: false,
        message: `Draft dasar gagal disimpan ke proyek "${project.name}" (${saved.message}) — revisi tidak diaktifkan. Coba lagi; pratinjau masih menunggu.`,
      };
    }
    const activation = activateRevision(project.id, pending);
    if (activation.ok) {
      return {
        ok: true,
        activation,
        project,
        created: false,
        projectNote: `Revisi diaktifkan di proyek "${project.name}".`,
      };
    }
    return { ok: false, activation, project, created: false, message: activation.message };
  }

  // 3) Buat proyek untuk draft ini (bagian dari konfirmasi yang
  //    sama). Tanpa draft dasar yang cocok, aktivasi tidak dapat
  //    dipersistenkan dengan jujur — tolak dengan langkah berikutnya,
  //    bukan jalan buntu diam.
  if (!isUsableBaseDraft(deps.baseDraft, pending)) {
    return {
      ok: false,
      activation: null,
      project: null,
      created: false,
      message:
        'Draft dasar pratinjau ini tidak ditemukan di sesi ini — revisi tidak dapat diaktifkan. ' +
        'Susun ulang draft RAB lewat chat, lalu kirim ulang revisinya.',
    };
  }
  const draftTitle = deps.baseDraft.title;
  const created = deps.createProjectForDraft(tempProjectNameForDraft(draftTitle), draftTitle);
  if (!created) {
    return {
      ok: false,
      activation: null,
      project: null,
      created: false,
      message:
        'Proyek baru untuk draft ini gagal dibuat — revisi tidak diaktifkan dan tidak ada yang berubah. ' +
        'Coba lagi, atau buat proyek manual lewat menu Proyek lalu klik aktivasi lagi.',
    };
  }
  const saved = saveDraft({ draft: deps.baseDraft, projectId: created.id, savedBy: 'manual' });
  if (!saved.ok) {
    return {
      ok: false,
      activation: null,
      project: created,
      created: true,
      message:
        `Proyek "${created.name}" sudah dibuat untuk draft ini, tetapi draft dasar gagal disimpan (${saved.message}) — ` +
        'revisi belum diaktifkan. Klik aktivasi lagi untuk mencoba menyimpan ke proyek itu.',
    };
  }
  const activation = activateRevision(created.id, pending);
  if (activation.ok) {
    return {
      ok: true,
      activation,
      project: created,
      created: true,
      projectNote: `Proyek "${created.name}" dibuat untuk draft ini dan revisi diaktifkan di proyek tersebut.`,
    };
  }
  return {
    ok: false,
    activation,
    project: created,
    created: true,
    message: `Proyek "${created.name}" dibuat untuk draft ini. ${activation.message}`,
  };
}
