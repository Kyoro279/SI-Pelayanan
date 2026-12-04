// public/js/detail-jadwal.js
// ==============================================================================================
// FILE LOGIKA UNTUK HALAMAN DETAIL JADWAL PELAYANAN
// File ini bertugas menampilkan rincian jadwal, daftar tim pelayan, setlist lagu ibadah, 
// fitur penambahan & penghapusan lagu, serta percakapan Pesan Izin berhalangan hadir.
// ==============================================================================================

const BULAN_INDONESIA_IZIN = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

// Menunggu hingga seluruh struktur halaman web (DOM) selesai dimuat oleh browser
document.addEventListener('DOMContentLoaded', async () => {

    // --- 1. TUNGGU PROSES AUTENTIKASI ---
    if (window.authReady) {
        await window.authReady;
    }

    // --- 2. AMBIL ID JADWAL DARI URL ---
    const urlParams = new URLSearchParams(window.location.search);
    const jadwalId = urlParams.get('id');

    if (!jadwalId) {
        alert("ID Jadwal tidak ditemukan!");
        window.location.href = '/jadwal';
        return;
    }

    // --- 3. PERIKSA HAK AKSES PENGGUNA (ADMIN / WP / SERVANT YANG TERJADWAL SEBAGAI WORSHIP LEADER) ---
    const role = window.userData ? (window.userData.role || '').trim().toLowerCase() : (window.isSuperAdmin ? 'admin' : 'guest');
    const isAdminOrWp = window.isSuperAdmin || role === 'admin' || role === 'worship planner' || role === 'wp';
    let canManageLaguJadwal = isAdminOrWp;

    // Sembunyikan dulu tombol kelola lagu sampai data jadwal selesai diperiksa
    if (!canManageLaguJadwal) {
        document.querySelectorAll('.admin-only').forEach(el => el.style.display = 'none');
    }

    const KEY_OPTIONS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
    const FLAT_TO_SHARP = { Db: 'C#', Eb: 'D#', Gb: 'F#', Ab: 'G#', Bb: 'A#' };
    const LOCAL_KEY_STORAGE = `kitteens_schedule_keys_${jadwalId}`;

    function normalizeKeyNote(rawKey) {
        const clean = String(rawKey || '').trim();
        if (!clean) return 'C';
        const mapped = FLAT_TO_SHARP[clean] || clean;
        return KEY_OPTIONS.includes(mapped) ? mapped : 'C';
    }

    function getSavedScheduleKeys() {
        try {
            const raw = localStorage.getItem(LOCAL_KEY_STORAGE);
            return raw ? JSON.parse(raw) : {};
        } catch (_) {
            return {};
        }
    }

    function saveScheduleKeysToLocal(daftarLagu = []) {
        try {
            const map = {};
            daftarLagu.forEach((item, idx) => {
                const sId = item.id_lagu || item.id;
                if (sId && item.nada_dasar) {
                    map[`${idx}_${sId}`] = normalizeKeyNote(item.nada_dasar);
                }
            });
            localStorage.setItem(LOCAL_KEY_STORAGE, JSON.stringify(map));
        } catch (_) { }
    }

    function applySavedScheduleKeys(daftarLagu = []) {
        const savedMap = getSavedScheduleKeys();
        daftarLagu.forEach((item, idx) => {
            if (item.has_custom_key) return;
            const sId = item.id_lagu || item.id;
            const localKey = savedMap[`${idx}_${sId}`];
            if (localKey) {
                item.nada_dasar = localKey;
            }
        });
    }

    // Mengecek apakah user yang sedang login dijadwalkan sebagai Worship Leader pada jadwal ini
    function isUserScheduledAsWorshipLeader(jadwal, userId, userName) {
        if (!jadwal) return false;
        const cleanName = (userName || '').trim().toLowerCase();

        // 1. Cek dari objek tim_pelayanan_id.worship_leader
        if (userId && jadwal.tim_pelayanan_id && Number(jadwal.tim_pelayanan_id.worship_leader) === Number(userId)) {
            return true;
        }

        // 2. Cek dari objek tim_pelayanan.worship_leader
        if (cleanName && jadwal.tim_pelayanan && String(jadwal.tim_pelayanan.worship_leader || '').trim().toLowerCase() === cleanName) {
            return true;
        }

        // 3. Cek dari array petugas (jadwal_tugas) yang perannya Worship Leader
        if (Array.isArray(jadwal.petugas)) {
            const foundWl = jadwal.petugas.some(p => {
                const roleKey = (p.role_key || '').toLowerCase();
                const peranName = (p.peran || '').trim().toLowerCase();
                const isWlRole = roleKey === 'worship_leader' || peranName === 'worship leader' || peranName === 'wl';
                if (!isWlRole) return false;
                if (userId && Number(p.id_pengguna) === Number(userId)) return true;
                if (cleanName && (p.nama_lengkap || '').trim().toLowerCase() === cleanName) return true;
                return false;
            });
            if (foundWl) return true;
        }

        return false;
    }

    // --- 4. VARIABEL PENYIMPAN DATA (STATE) ---
    let currentJadwal = null;
    let allSongs = [];
    let pendingSongsToAdd = []; // Array sementara untuk memilih banyak lagu sekaligus sebelum disimpan
    let activeIzinChat = null;

    // --- 5. TANGKAP ELEMEN-ELEMEN TAMPILAN (DOM) ---
    const loadingIndicator = document.getElementById('loading-indicator');
    const detailContent = document.getElementById('detail-content');

    const detailTanggal = document.getElementById('detail-tanggal');
    const detailJudul = document.getElementById('detail-judul');
    const detailTujuan = document.getElementById('detail-tujuan');
    const detailPengkotbah = document.getElementById('detail-pengkotbah');
    const timListContainer = document.getElementById('tim-list-container');
    const laguListContainer = document.getElementById('lagu-list-container');

    const btnTambahLagu = document.getElementById('btn-tambah-lagu');
    const formTambahLagu = document.getElementById('form-tambah-lagu');
    const searchBankLaguInput = document.getElementById('search-bank-lagu');
    const filterBankLaguKategori = document.getElementById('filter-bank-lagu-kategori');
    const bankLaguPickerList = document.getElementById('bank-lagu-picker-list');
    const selectedSongsSection = document.getElementById('selected-songs-section');
    const selectedSongsQueue = document.getElementById('selected-songs-queue');
    const selectedSongsCountBadge = document.getElementById('selected-songs-count');
    const btnSubmitLagu = document.getElementById('btn-submit-lagu');
    const btnCancelLagu = document.getElementById('btn-cancel-lagu');

    // ==============================================================================================
    // FUNGSI UTAMA: MEMUAT SELURUH DATA DARI SERVER
    // ==============================================================================================
    async function loadData() {
        try {
            // Langkah A: Ambil data detail jadwal yang dipilih berdasarkan ID-nya
            const resJadwal = await fetch(`/api/jadwal/${jadwalId}`);
            const dataJadwal = await resJadwal.json();

            if (!dataJadwal.success || !dataJadwal.data) {
                alert("Gagal memuat jadwal!");
                window.location.href = '/jadwal';
                return;
            }

            currentJadwal = dataJadwal.data;
            if (Array.isArray(currentJadwal.daftar_lagu)) {
                applySavedScheduleKeys(currentJadwal.daftar_lagu);
            }

            // Cek apakah pengguna yang sedang login adalah Servant yang terpilih sebagai Worship Leader pada jadwal ini
            const { userId: currUid, userName: currUname } = await getCurrentUserInfo();
            const isAssignedWlOnThisJadwal = isUserScheduledAsWorshipLeader(currentJadwal, currUid, currUname);
            canManageLaguJadwal = isAdminOrWp || isAssignedWlOnThisJadwal;

            document.querySelectorAll('.admin-only').forEach(el => {
                el.style.display = canManageLaguJadwal ? '' : 'none';
            });

            // Langkah B: Jika user berhak mengelola lagu (Admin, WP, atau Servant yang menjadi WL di jadwal ini), ambil seluruh data lagu dari bank lagu
            if (canManageLaguJadwal) {
                const resLagu = await fetch('/api/lagu');
                const dataLagu = await resLagu.json();

                if (dataLagu.success) {
                    allSongs = dataLagu.data || [];
                    renderMultiSongPicker();
                }
            }

            // Langkah C: Gambar data informasi jadwal dan tim pelayanan ke kolom kiri
            renderDetail();

            // Langkah D: Gambar daftar setlist lagu yang sudah dipilih ke kolom kanan
            renderDaftarLagu();

            // Langkah E: Muat dan tampilkan bagian Pesan Izin di bawah grid
            await loadPesanIzin();

            // Sembunyikan lingkaran pemuatan (loading) dan tampilkan konten utama halaman
            loadingIndicator.style.display = 'none';
            detailContent.style.display = 'grid';

        } catch (error) {
            console.error("Error loading data:", error);
            alert("Terjadi kesalahan saat memuat data.");
        }
    }

    // ==============================================================================================
    // FUNGSI MULTI-PICKER BANK LAGU (PILIH BEBERAPA LAGU SEKALIGUS & ATUR NADA DASAR)
    // ==============================================================================================
    function renderMultiSongPicker() {
        if (!bankLaguPickerList) return;

        const searchTerm = searchBankLaguInput ? searchBankLaguInput.value.trim().toLowerCase() : '';
        const selectedCat = filterBankLaguKategori ? filterBankLaguKategori.value : 'all';

        const existingIds = new Set(
            (currentJadwal && Array.isArray(currentJadwal.daftar_lagu) ? currentJadwal.daftar_lagu : [])
                .map(s => String(s.id_lagu || s.id))
        );

        const filtered = allSongs.filter(lagu => {
            const title = (lagu.judul_lagu || lagu.judul || '').toLowerCase();
            const artist = (lagu.pengarang || lagu.penyanyi || '').toLowerCase();
            const cat = lagu.kategori || 'Worship';
            const matchSearch = !searchTerm || title.includes(searchTerm) || artist.includes(searchTerm);
            const matchCat = selectedCat === 'all' || cat === selectedCat;
            return matchSearch && matchCat;
        });

        if (filtered.length === 0) {
            bankLaguPickerList.innerHTML = '<div class="empty-lagu" style="padding: 16px;">Lagu tidak ditemukan.</div>';
            return;
        }

        bankLaguPickerList.innerHTML = '';

        filtered.forEach(lagu => {
            const songId = String(lagu.id_lagu || lagu.id);
            const judul = lagu.judul_lagu || lagu.judul || 'Tanpa Judul';
            const penyanyi = lagu.pengarang || lagu.penyanyi || 'Unknown Artist';
            const origKey = (lagu.nada_dasar || '-').trim() || '-';
            const isPicked = pendingSongsToAdd.some(p => String(p.id_lagu) === songId);
            const isAlreadyInSchedule = existingIds.has(songId);

            const row = document.createElement('div');
            row.className = `picker-song-row${isPicked ? ' selected' : ''}`;
            row.innerHTML = `
                <div class="picker-song-left">
                    <div class="picker-checkbox">
                        ${isPicked ? '<i class="ph-bold ph-check"></i>' : ''}
                    </div>
                    <div class="picker-song-info">
                        <span class="picker-song-title">${escapeHtmlIzin(judul)}</span>
                        <span class="picker-song-artist">${escapeHtmlIzin(penyanyi)}</span>
                    </div>
                </div>
                <div class="picker-song-right">
                    ${isAlreadyInSchedule ? '<span class="picker-in-schedule-tag">Di jadwal</span>' : ''}
                    <span class="picker-orig-key">Asli: ${escapeHtmlIzin(origKey)}</span>
                </div>
            `;

            row.addEventListener('click', () => {
                togglePendingSong(lagu);
            });

            bankLaguPickerList.appendChild(row);
        });
    }

    function togglePendingSong(lagu) {
        const songId = String(lagu.id_lagu || lagu.id);
        const existingIdx = pendingSongsToAdd.findIndex(p => String(p.id_lagu) === songId);

        if (existingIdx !== -1) {
            pendingSongsToAdd.splice(existingIdx, 1);
        } else {
            const origKey = normalizeKeyNote(lagu.nada_dasar);
            pendingSongsToAdd.push({
                id_lagu: lagu.id_lagu || lagu.id,
                judul: lagu.judul_lagu || lagu.judul || 'Tanpa Judul',
                judul_lagu: lagu.judul_lagu || lagu.judul || 'Tanpa Judul',
                nada_dasar: origKey,
                nada_dasar_asli: (lagu.nada_dasar || '').trim()
            });
        }

        renderMultiSongPicker();
        renderPendingSongsQueue();
    }

    function renderPendingSongsQueue() {
        const count = pendingSongsToAdd.length;
        if (selectedSongsCountBadge) {
            selectedSongsCountBadge.textContent = `${count} dipilih`;
        }
        if (btnSubmitLagu) {
            btnSubmitLagu.textContent = count > 0 ? `Masukkan ${count} Lagu` : 'Masukkan Lagu';
        }
        if (!selectedSongsSection || !selectedSongsQueue) return;

        if (count === 0) {
            selectedSongsSection.style.display = 'none';
            selectedSongsQueue.innerHTML = '';
            return;
        }

        selectedSongsSection.style.display = 'block';
        selectedSongsQueue.innerHTML = '';
        const baseNumber = (currentJadwal && Array.isArray(currentJadwal.daftar_lagu)) ? currentJadwal.daftar_lagu.length : 0;

        pendingSongsToAdd.forEach((song, idx) => {
            const itemEl = document.createElement('div');
            itemEl.className = 'pending-song-item';
            const currentKey = normalizeKeyNote(song.nada_dasar);

            itemEl.innerHTML = `
                <div class="pending-song-left">
                    <span class="pending-song-num">#${baseNumber + idx + 1}</span>
                    <span class="pending-song-name" title="${escapeHtmlIzin(song.judul)}">${escapeHtmlIzin(song.judul)}</span>
                </div>
                <div class="pending-song-controls">
                    <select class="pending-key-select" data-pending-idx="${idx}" title="Pilih Nada Dasar">
                        ${KEY_OPTIONS.map(k => `<option value="${k}" ${k === currentKey ? 'selected' : ''}>${k}</option>`).join('')}
                    </select>
                    <button type="button" class="btn-remove-pending" data-pending-idx="${idx}" title="Hapus dari pilihan">
                        <i class="ph-bold ph-x"></i>
                    </button>
                </div>
            `;

            const keySel = itemEl.querySelector('.pending-key-select');
            if (keySel) {
                keySel.addEventListener('change', (e) => {
                    pendingSongsToAdd[idx].nada_dasar = e.target.value;
                });
            }

            const btnRem = itemEl.querySelector('.btn-remove-pending');
            if (btnRem) {
                btnRem.addEventListener('click', () => {
                    pendingSongsToAdd.splice(idx, 1);
                    renderMultiSongPicker();
                    renderPendingSongsQueue();
                });
            }

            selectedSongsQueue.appendChild(itemEl);
        });
    }

    if (searchBankLaguInput) {
        searchBankLaguInput.addEventListener('input', renderMultiSongPicker);
    }
    if (filterBankLaguKategori) {
        filterBankLaguKategori.addEventListener('change', renderMultiSongPicker);
    }

    // ==============================================================================================
    // FUNGSI MERENDER INFORMASI JADWAL & TIM PELAYANAN (KOLOM KIRI)
    // ==============================================================================================
    function renderDetail() {
        const HARI_DETAIL = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
        const rawDate = currentJadwal.tanggal || currentJadwal.tanggal_pelayanan || '';
        const cleanDate = rawDate.includes('T') ? rawDate.split('T')[0] : rawDate;
        const parts = cleanDate.split('-');

        let formattedDate = cleanDate;
        if (parts.length === 3) {
            const year = parseInt(parts[0], 10);
            const month = parseInt(parts[1], 10) - 1;
            const day = parseInt(parts[2], 10);
            const dateObj = new Date(year, month, day);
            formattedDate = `${HARI_DETAIL[dateObj.getDay()]}, ${day} ${BULAN_INDONESIA_IZIN[month]} ${year}`;
        }

        const rawWaktu = currentJadwal.jam_pelayanan || currentJadwal.waktu || '17:00';
        const cleanWaktu = rawWaktu.length >= 5 ? rawWaktu.substring(0, 5) : rawWaktu;
        const timeDisplay = cleanWaktu ? ` • ${cleanWaktu} WIB` : '';

        detailTanggal.textContent = `${formattedDate.toUpperCase()}${timeDisplay}`;

        detailJudul.textContent = currentJadwal.tema_kotbah || currentJadwal.judul || currentJadwal.tema_pelayanan;
        detailTujuan.textContent = currentJadwal.tujuan_ringkasan || currentJadwal.tujuan || '-';
        detailPengkotbah.textContent = currentJadwal.pengkotbah || '-';

        // --- BAGIAN TIM PELAYANAN ---
        const tim = currentJadwal.tim_pelayanan || {};

        const timOrder = [
            { key: 'worship_leader', label: 'Worship Leader' },
            { key: 'singer', label: 'Singer' },
            { key: 'pianis', label: 'Pianis' },
            { key: 'bassist', label: 'Bassist' },
            { key: 'gitaris', label: 'Gitaris' },
            { key: 'drummer', label: 'Drummer' },
            { key: 'mcm', label: 'MCM' },
            { key: 'lighting', label: 'Lighting' },
            { key: 'soundman', label: 'Soundman' },
            { key: 'usher', label: 'Usher' }
        ];

        timListContainer.innerHTML = '';

        timOrder.forEach(t => {
            let val = tim[t.key] || '-';

            if (t.key === 'singer' && (tim.singer_1 || tim.singer_2)) {
                val = [tim.singer_1, tim.singer_2].filter(Boolean).join(', ');
            }
            if (t.key === 'usher' && (tim.usher_1 || tim.usher_2)) {
                val = [tim.usher_1, tim.usher_2].filter(Boolean).join(', ');
            }
            if (t.key === 'pianis' && tim.pianist) val = tim.pianist;

            const row = document.createElement('div');
            row.className = 'tim-row';
            row.innerHTML = `<div class="tim-label">${t.label}</div><div class="tim-value">${val}</div>`;
            timListContainer.appendChild(row);
        });
    }

    // ==============================================================================================
    // FUNGSI MERENDER DAFTAR LAGU / SETLIST (KOLOM KANAN)
    // ==============================================================================================
    function renderDaftarLagu() {
        laguListContainer.innerHTML = '';
        const daftarLagu = currentJadwal.daftar_lagu || [];

        if (daftarLagu.length === 0) {
            laguListContainer.innerHTML = '<div class="empty-lagu">Belum ada lagu.</div>';
            return;
        }

        daftarLagu.forEach((lagu, index) => {
            const item = document.createElement('div');
            item.className = 'lagu-item';
            item.style.cursor = 'pointer';

            const btnDelete = canManageLaguJadwal ? `<button class="btn-remove-lagu" data-index="${index}"><i class="ph ph-trash"></i></button>` : '';

            const namaJudul = lagu.judul_lagu || lagu.judul || 'Tanpa Judul';
            const laguIdRef = lagu.id_lagu || lagu.id || '';
            const currentKeyVal = normalizeKeyNote(lagu.nada_dasar);
            const rawOrigKey = (lagu.nada_dasar_asli || '').trim();
            const normalizedOrigKey = rawOrigKey ? normalizeKeyNote(rawOrigKey) : '';
            const showTransposedNote = normalizedOrigKey && normalizedOrigKey !== currentKeyVal;

            const keyDisplayHtml = canManageLaguJadwal
                ? `<select class="lagu-key-select" data-index="${index}" title="Klik untuk ubah nada dasar pada jadwal ini">
                    ${KEY_OPTIONS.map(k => `<option value="${k}" ${k === currentKeyVal ? 'selected' : ''}>${k}</option>`).join('')}
                   </select>`
                : `<div class="lagu-key">${currentKeyVal || '-'}</div>`;

            item.innerHTML = `
                <div style="display:flex; align-items:center; gap: 12px; min-width: 0; flex: 1;">
                    <span style="font-weight:bold; color:#3182ce; flex-shrink: 0;">${index + 1}</span>
                    <div class="lagu-title-group">
                        <span class="lagu-title">${escapeHtmlIzin(namaJudul)}</span>
                        ${showTransposedNote ? `<span class="lagu-orig-note">Nada asli: ${escapeHtmlIzin(rawOrigKey)}</span>` : ''}
                    </div>
                </div>
                <div class="lagu-actions">
                    ${keyDisplayHtml}
                    ${btnDelete}
                </div>
            `;

            item.addEventListener('click', (e) => {
                if (e.target.closest('.btn-remove-lagu') || e.target.closest('.lagu-key-select')) return;
                window.location.href = `/detail-lagu.html?id=${laguIdRef}&jadwal_id=${jadwalId}&index=${index}`;
            });

            laguListContainer.appendChild(item);
        });

        if (canManageLaguJadwal) {
            document.querySelectorAll('.lagu-key-select').forEach(sel => {
                sel.addEventListener('click', (e) => e.stopPropagation());
                sel.addEventListener('change', async (e) => {
                    const idx = parseInt(e.currentTarget.getAttribute('data-index'), 10);
                    const newKey = e.currentTarget.value;
                    await updateKeyLaguJadwal(idx, newKey);
                });
            });

            document.querySelectorAll('.btn-remove-lagu').forEach(btn => {
                btn.addEventListener('click', async (e) => {
                    const idx = e.currentTarget.getAttribute('data-index');
                    const isConfirmed = window.showPopupConfirm
                        ? await window.showPopupConfirm('Apakah Anda yakin ingin menghapus lagu ini dari jadwal?')
                        : confirm('Hapus lagu ini dari jadwal?');
                    if (isConfirmed) {
                        await hapusLaguDariJadwal(idx);
                    }
                });
            });
        }
    }

    // ==============================================================================================
    // INTERAKSI FORMULIR TAMBAH LAGU (BUKA / TUTUP FORM MULTI-LAGU)
    // ==============================================================================================
    if (btnTambahLagu) {
        btnTambahLagu.addEventListener('click', () => {
            formTambahLagu.style.display = 'block';
            btnTambahLagu.style.display = 'none';
            pendingSongsToAdd = [];
            if (searchBankLaguInput) searchBankLaguInput.value = '';
            if (filterBankLaguKategori) filterBankLaguKategori.value = 'all';
            renderMultiSongPicker();
            renderPendingSongsQueue();
            if (searchBankLaguInput) searchBankLaguInput.focus();
        });
    }

    if (btnCancelLagu) {
        btnCancelLagu.addEventListener('click', () => {
            formTambahLagu.style.display = 'none';
            btnTambahLagu.style.display = 'block';
            pendingSongsToAdd = [];
            renderPendingSongsQueue();
        });
    }

    // ==============================================================================================
    // MEMPROSES PENAMBAHAN BEBERAPA LAGU SEKALIGUS KE DALAM JADWAL
    // ==============================================================================================
    if (btnSubmitLagu) {
        btnSubmitLagu.addEventListener('click', async () => {
            if (pendingSongsToAdd.length === 0) {
                if (window.showPopupAlert) {
                    window.showPopupAlert('Silakan pilih minimal 1 lagu terlebih dahulu.', 'warning');
                } else {
                    alert("Silakan pilih minimal 1 lagu terlebih dahulu.");
                }
                return;
            }

            const existingSongs = Array.isArray(currentJadwal.daftar_lagu) ? [...currentJadwal.daftar_lagu] : [];
            const addedCount = pendingSongsToAdd.length;
            const daftarLaguBaru = [
                ...existingSongs,
                ...pendingSongsToAdd.map(s => ({
                    id_lagu: s.id_lagu,
                    judul: s.judul,
                    judul_lagu: s.judul_lagu,
                    nada_dasar: normalizeKeyNote(s.nada_dasar),
                    nada_dasar_asli: s.nada_dasar_asli || ''
                }))
            ];

            btnSubmitLagu.disabled = true;
            btnSubmitLagu.textContent = 'Menyimpan...';

            try {
                const res = await fetch(`/api/jadwal/${jadwalId}`, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ daftar_lagu: daftarLaguBaru })
                });

                const data = await res.json();

                if (data.success) {
                    currentJadwal.daftar_lagu = daftarLaguBaru;
                    saveScheduleKeysToLocal(daftarLaguBaru);
                    renderDaftarLagu();
                    btnCancelLagu.click();
                    if (window.showPopupAlert) {
                        const msg = addedCount > 1
                            ? `${addedCount} Lagu Berhasil Ditambahkan`
                            : 'Lagu Berhasil Ditambahkan';
                        window.showPopupAlert(msg, 'success');
                    }
                } else {
                    if (window.showPopupAlert) {
                        window.showPopupAlert('Gagal menyimpan lagu ke jadwal.', 'error');
                    } else {
                        alert('Gagal menyimpan lagu ke jadwal.');
                    }
                }
            } catch (err) {
                console.error(err);
                if (window.showPopupAlert) {
                    window.showPopupAlert('Terjadi kesalahan saat menyimpan.', 'error');
                } else {
                    alert('Terjadi kesalahan saat menyimpan.');
                }
            } finally {
                btnSubmitLagu.disabled = false;
                btnSubmitLagu.textContent = pendingSongsToAdd.length > 0 ? `Masukkan ${pendingSongsToAdd.length} Lagu` : 'Masukkan Lagu';
            }
        });
    }

    // ==============================================================================================
    // FUNGSI MENGUBAH NADA DASAR LAGU PADA JADWAL INI (SETELAH LAGU DITAMBAHKAN)
    // ==============================================================================================
    async function updateKeyLaguJadwal(index, newKey) {
        const daftarLaguSekarang = currentJadwal.daftar_lagu || [];
        if (!daftarLaguSekarang[index]) return;

        daftarLaguSekarang[index].nada_dasar = normalizeKeyNote(newKey);
        saveScheduleKeysToLocal(daftarLaguSekarang);

        try {
            const res = await fetch(`/api/jadwal/${jadwalId}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ daftar_lagu: daftarLaguSekarang })
            });
            const data = await res.json();

            if (data.success) {
                currentJadwal.daftar_lagu = daftarLaguSekarang;
                renderDaftarLagu();
                if (window.showPopupAlert) {
                    window.showPopupAlert('Nada Dasar Lagu Berhasil Diperbaharui', 'success');
                }
            }
        } catch (err) {
            console.error(err);
            if (window.showPopupAlert) {
                window.showPopupAlert('Gagal memperbarui nada dasar lagu.', 'error');
            }
        }
    }

    // ==============================================================================================
    // FUNGSI MENGHAPUS LAGU DARI JADWAL
    // ==============================================================================================
    async function hapusLaguDariJadwal(index) {
        const daftarLaguSekarang = currentJadwal.daftar_lagu || [];
        daftarLaguSekarang.splice(index, 1);

        try {
            const res = await fetch(`/api/jadwal/${jadwalId}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ daftar_lagu: daftarLaguSekarang })
            });
            const data = await res.json();

            if (data.success) {
                currentJadwal.daftar_lagu = daftarLaguSekarang;
                saveScheduleKeysToLocal(daftarLaguSekarang);
                renderDaftarLagu();
                if (window.showPopupAlert) {
                    window.showPopupAlert('Lagu Berhasil Dihapus', 'success');
                }
            }
        } catch (err) {
            console.error(err);
            alert('Gagal menghapus lagu.');
        }
    }

    // ==============================================================================================
    // FITUR PESAN IZIN BERHALANGAN (SESUAI GAMBAR 4 & PRIVASI PELAYAN TERJADWAL)
    // ==============================================================================================
    async function getCurrentUserInfo() {
        let userId = window.userData ? window.userData.id_pengguna : null;
        let userName = window.userData && window.userData.nama_lengkap
            ? window.userData.nama_lengkap.trim()
            : '';
        let userEmail = window.userData && window.userData.email ? window.userData.email : '';
        let userRole = window.userData && window.userData.role
            ? window.userData.role.trim().toLowerCase()
            : (window.isSuperAdmin ? 'admin' : '');

        if ((!userName || !userEmail) && window.supabaseClient) {
            try {
                const { data: { session } } = await window.supabaseClient.auth.getSession();
                if (session && session.user) {
                    const meta = session.user.user_metadata || {};
                    if (!userEmail) userEmail = session.user.email || '';
                    if (!userName) {
                        userName = (meta.full_name || meta.name || (userEmail ? userEmail.split('@')[0] : '')).trim();
                    }
                }
            } catch (e) {
                console.warn('Gagal mengambil session user:', e);
            }
        }

        if (!userName && window.isSuperAdmin) {
            userName = 'Admin KITTEENS';
        }

        return { userId, userName, userEmail, userRole };
    }

    function getScheduledUserIdInJadwal(userId, userName) {
        if (!currentJadwal) return userId;

        const petugasList = Array.isArray(currentJadwal.petugas) ? currentJadwal.petugas : [];
        if (userId) {
            const byId = petugasList.find(p => Number(p.id_pengguna) === Number(userId));
            if (byId) return Number(byId.id_pengguna);
        }
        if (userName) {
            const cleanName = userName.trim().toLowerCase();
            const byName = petugasList.find(p => (p.nama_lengkap || '').trim().toLowerCase() === cleanName);
            if (byName && byName.id_pengguna) return Number(byName.id_pengguna);
        }

        const timIds = currentJadwal.tim_pelayanan_id || {};
        if (userId && Object.values(timIds).some(id => Number(id) === Number(userId))) {
            return Number(userId);
        }
        const timNames = currentJadwal.tim_pelayanan || {};
        if (userName) {
            const cleanName = userName.trim().toLowerCase();
            for (const [roleKey, nameVal] of Object.entries(timNames)) {
                if (String(nameVal || '').trim().toLowerCase() === cleanName && timIds[roleKey]) {
                    return Number(timIds[roleKey]);
                }
            }
        }

        return userId;
    }

    function isUserScheduledInJadwal(userId, userName) {
        if (!currentJadwal) return false;

        // 1. Cek berdasarkan daftar petugas (jadwal_tugas)
        const petugasList = Array.isArray(currentJadwal.petugas) ? currentJadwal.petugas : [];
        if (userId && petugasList.some(p => Number(p.id_pengguna) === Number(userId))) {
            return true;
        }
        if (userName) {
            const cleanName = userName.trim().toLowerCase();
            if (petugasList.some(p => (p.nama_lengkap || '').trim().toLowerCase() === cleanName)) {
                return true;
            }
        }

        // 2. Cek berdasarkan objek tim_pelayanan_id dan tim_pelayanan
        const timIds = currentJadwal.tim_pelayanan_id || {};
        if (userId && Object.values(timIds).some(id => Number(id) === Number(userId))) {
            return true;
        }
        const timNames = currentJadwal.tim_pelayanan || {};
        if (userName) {
            const cleanName = userName.trim().toLowerCase();
            if (Object.values(timNames).some(n => String(n || '').trim().toLowerCase() === cleanName)) {
                return true;
            }
        }

        return false;
    }

    function isSchedulePassed(jadwal) {
        if (!jadwal) return false;
        const rawDate = jadwal.tanggal_pelayanan || jadwal.tanggal || '';
        if (!rawDate) return false;

        const cleanDate = rawDate.includes('T') ? rawDate.split('T')[0] : rawDate;
        const parts = cleanDate.split('-');
        if (parts.length !== 3) return false;

        const year = parseInt(parts[0], 10);
        const month = parseInt(parts[1], 10) - 1;
        const day = parseInt(parts[2], 10);

        const rawTime = jadwal.jam_pelayanan || jadwal.waktu || '23:59';
        const timeParts = String(rawTime).split(':');
        const hours = parseInt(timeParts[0], 10) || 0;
        const minutes = parseInt(timeParts[1], 10) || 0;
        const seconds = parseInt(timeParts[2], 10) || 0;

        const scheduleDateTime = new Date(year, month, day, hours, minutes, seconds, 0);
        return new Date().getTime() >= scheduleDateTime.getTime();
    }

    async function loadPesanIzin() {
        const berhalanganSection = document.getElementById('berhalangan-section');
        if (!berhalanganSection) return;

        // Jika jadwal sudah melewati tanggal & jam pelaksanaan, sembunyikan bagian pesan izin di frontend (tanpa menghapus dari database)
        if (isSchedulePassed(currentJadwal)) {
            berhalanganSection.style.display = 'none';
            return;
        }

        const { userId: rawUserId, userName: currentUserName, userRole } = await getCurrentUserInfo();
        const currentUserId = getScheduledUserIdInJadwal(rawUserId, currentUserName);

        if (!currentUserName) {
            berhalanganSection.style.display = 'none';
            return;
        }

        const isScheduled = isUserScheduledInJadwal(currentUserId, currentUserName);
        const isWorshipPlanner = userRole === 'worship planner' || userRole === 'wp';

        // Servant / WL / MD yang TIDAK terjadwal di jadwal ini tidak boleh melihat atau mengirim Pesan Izin
        if (!isScheduled && !isWorshipPlanner) {
            berhalanganSection.style.display = 'none';
            return;
        }

        try {
            // Jika user terjadwal di jadwal ini, ambil HANYA percakapan izin milik dirinya sendiri (privasi 1-on-1)
            let apiUrl = `/api/berhalangan?id_jadwal=${jadwalId}`;
            if (isScheduled && currentUserId) {
                apiUrl += `&id_pengguna=${currentUserId}`;
            }

            const res = await fetch(apiUrl);
            const json = await res.json();
            const chats = (json && json.data) ? json.data : [];

            let matchedChat = null;
            if (isScheduled) {
                // Pelayan yang terjadwal HANYA boleh melihat percakapan miliknya sendiri
                if (currentUserId) {
                    matchedChat = chats.find(c => Number(c.id_pengguna) === Number(currentUserId));
                }
                if (!matchedChat && currentUserName) {
                    matchedChat = chats.find(c => (c.nama || '').trim().toLowerCase() === currentUserName.toLowerCase());
                }
            } else if (isWorshipPlanner) {
                // Jika Worship Planner yang tidak terjadwal membuka Detail Jadwal, tampilkan hanya jika ada pesan izin masuk
                if (chats.length === 0) {
                    berhalanganSection.style.display = 'none';
                    return;
                }
                matchedChat = chats[0];
            }

            berhalanganSection.style.display = 'block';
            activeIzinChat = matchedChat || null;

            // Hanya tandai 'Dibaca' jika yang sedang membuka halaman ini adalah pengirim pesan izin itu sendiri
            const isChatOwner = Boolean(
                activeIzinChat && (
                    (currentUserId && Number(activeIzinChat.id_pengguna) === Number(currentUserId)) ||
                    (currentUserName && (activeIzinChat.nama || '').trim().toLowerCase() === currentUserName.toLowerCase())
                )
            );

            const hasUnreadWpReply = activeIzinChat && (
                activeIzinChat.status_baca === 'Belum Dibaca' ||
                (Array.isArray(activeIzinChat.messages) && activeIzinChat.messages.some(m => m.sender === 'wp' && m.status_baca === 'Belum Dibaca'))
            );

            if (activeIzinChat && isChatOwner && activeIzinChat.pesan_balasan && hasUnreadWpReply) {
                try {
                    const readRes = await fetch(`/api/berhalangan/${activeIzinChat.id_chat}/baca`, { method: 'PUT' });
                    const readJson = await readRes.json();
                    if (readJson && readJson.success && readJson.data) {
                        activeIzinChat = readJson.data;
                    }
                } catch (e) {
                    console.warn('Gagal memperbarui status baca:', e);
                }
            }

            // Sembunyikan kotak kirim pesan izin jika yang melihat adalah WP yang tidak terjadwal di pelayanan ini (WP membalas dari menu Berhalangan)
            const replyBoxEl = berhalanganSection.querySelector('.izin-reply-box');
            if (replyBoxEl) {
                replyBoxEl.style.display = isScheduled ? 'block' : 'none';
            }

            renderPesanIzin(currentUserName);
        } catch (err) {
            console.error('Gagal memuat pesan izin:', err);
            renderPesanIzin(currentUserName);
        }
    }

    function renderPesanIzin(fallbackUserName) {
        const subtitleEl = document.getElementById('izin-subtitle');
        const statusBadgeEl = document.getElementById('izin-status-badge');
        const chatContainer = document.getElementById('izin-chat-container');
        const replyLabelEl = document.getElementById('izin-reply-label') || document.querySelector('.izin-reply-label');
        const inputAlasanEl = document.getElementById('input-alasan-berhalangan');
        const btnSubmitEl = document.getElementById('btn-submit-berhalangan');
        const judulJadwal = currentJadwal.tema_kotbah || currentJadwal.judul || currentJadwal.tema_pelayanan || 'Pelayanan';

        const displaySenderName = activeIzinChat ? activeIzinChat.nama : fallbackUserName;
        if (subtitleEl) {
            subtitleEl.textContent = `${displaySenderName} • ${judulJadwal}`;
        }

        if (!activeIzinChat) {
            if (statusBadgeEl) statusBadgeEl.style.display = 'none';
            if (chatContainer) {
                chatContainer.innerHTML = '';
                chatContainer.style.display = 'none';
            }
            if (replyLabelEl) replyLabelEl.textContent = 'Isi Pesan';
            if (inputAlasanEl) inputAlasanEl.placeholder = 'Tulis alasan berhalangan Anda untuk Worship Planner...';
            if (btnSubmitEl) btnSubmitEl.title = 'Kirim Pesan (Enter)';
            return;
        }

        if (replyLabelEl) replyLabelEl.textContent = 'Balas';
        if (inputAlasanEl) inputAlasanEl.placeholder = 'Tulis balasan untuk Worship Planner...';
        if (btnSubmitEl) btnSubmitEl.title = 'Kirim Balasan (Enter)';

        if (chatContainer) chatContainer.style.display = 'flex';

        const isSelesai = activeIzinChat.status_penanganan === 'Selesai';
        if (statusBadgeEl) {
            statusBadgeEl.style.display = 'inline-block';
            statusBadgeEl.className = `izin-status-pill ${isSelesai ? 'selesai' : 'proses'}`;
            statusBadgeEl.textContent = isSelesai ? 'Selesai' : 'Sedang Proses';
        }

        const senderInitials = getInitialsIzin(activeIzinChat.nama);
        const messages = Array.isArray(activeIzinChat.messages) && activeIzinChat.messages.length > 0
            ? activeIzinChat.messages
            : [
                ...(activeIzinChat.isi_pesan && activeIzinChat.isi_pesan !== '-' ? [{
                    sender: 'pelayan',
                    nama: activeIzinChat.nama,
                    text: activeIzinChat.isi_pesan,
                    timestamp: activeIzinChat.timestamp_kirim
                }] : []),
                ...(activeIzinChat.pesan_balasan ? [{
                    sender: 'wp',
                    nama: 'Worship Planner',
                    text: activeIzinChat.pesan_balasan,
                    timestamp: activeIzinChat.timestamp_balas || activeIzinChat.timestamp_kirim,
                    status_baca: activeIzinChat.status_baca
                }] : [])
            ];

        let lastDateStr = '';
        const htmlParts = [];

        messages.forEach(msg => {
            const dateStr = formatTanggalIzin(msg.timestamp);
            const timeStr = formatJamIzin(msg.timestamp);

            if (dateStr && dateStr !== lastDateStr) {
                htmlParts.push(`
                    <div class="izin-date-separator">
                        <span>${escapeHtmlIzin(dateStr)}</span>
                    </div>
                `);
                lastDateStr = dateStr;
            }

            if (msg.sender === 'wp') {
                const statusBacaStr = formatStatusBacaIzin(msg.status_baca);
                htmlParts.push(`
                    <div class="izin-chat-row">
                        <div class="izin-avatar">WP</div>
                        <div class="izin-bubble dark">
                            <div class="izin-bubble-sender">Worship Planner</div>
                            <div class="izin-bubble-text">${escapeHtmlIzin(msg.text)}</div>
                            <div class="izin-bubble-footer">
                                <span>${escapeHtmlIzin(timeStr)}</span>
                                <span class="izin-read-badge">${escapeHtmlIzin(statusBacaStr)}</span>
                            </div>
                        </div>
                    </div>
                `);
            } else {
                htmlParts.push(`
                    <div class="izin-chat-row">
                        <div class="izin-avatar">${escapeHtmlIzin(senderInitials)}</div>
                        <div class="izin-bubble light">
                            <div class="izin-bubble-sender">${escapeHtmlIzin(msg.nama || activeIzinChat.nama)}</div>
                            <div class="izin-bubble-text">${escapeHtmlIzin(msg.text)}</div>
                            <div class="izin-bubble-footer">
                                <span>${escapeHtmlIzin(timeStr)}</span>
                            </div>
                        </div>
                    </div>
                `);
            }
        });

        if (chatContainer) {
            chatContainer.innerHTML = htmlParts.join('');
        }
    }

    const btnSubmitBerhalangan = document.getElementById('btn-submit-berhalangan');
    const inputAlasanBerhalangan = document.getElementById('input-alasan-berhalangan');

    async function handleSendPesanIzin() {
        const inputAlasan = document.getElementById('input-alasan-berhalangan');
        if (!inputAlasan || (btnSubmitBerhalangan && btnSubmitBerhalangan.disabled)) return;
        const alasan = inputAlasan.value.trim();

        if (!alasan) {
            if (window.showPopupAlert) {
                window.showPopupAlert('Silakan tulis pesan terlebih dahulu.', 'warning');
            } else {
                alert('Silakan tulis pesan terlebih dahulu.');
            }
            inputAlasan.focus();
            return;
        }

        if (btnSubmitBerhalangan) btnSubmitBerhalangan.disabled = true;

        const { userId: rawUserId, userName: currentUserName, userEmail: currentUserEmail } = await getCurrentUserInfo();
        const currentUserId = getScheduledUserIdInJadwal(rawUserId, currentUserName);

        try {
            let res;
            if (activeIzinChat && activeIzinChat.id_chat) {
                res = await fetch(`/api/berhalangan/${activeIzinChat.id_chat}/balas`, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        sender_type: 'pelayan',
                        isi_pesan: alasan,
                        alasan: alasan
                    })
                });
            } else {
                res = await fetch('/api/berhalangan', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        id_pengguna: currentUserId,
                        nama: currentUserName || 'Pelayan',
                        email: currentUserEmail,
                        id_jadwal: currentJadwal.id_jadwal || currentJadwal.id || jadwalId,
                        isi_pesan: alasan,
                        alasan: alasan
                    })
                });
            }

            const data = await res.json();
            if (res.ok && data.success) {
                inputAlasan.value = '';
                if (data.data) {
                    activeIzinChat = data.data;
                    renderPesanIzin(currentUserName);
                }
                await loadPesanIzin();
            } else {
                alert(data.message || 'Gagal mengirim pesan izin.');
            }
        } catch (err) {
            console.error(err);
            alert('Terjadi kesalahan sistem.');
        } finally {
            if (btnSubmitBerhalangan) {
                btnSubmitBerhalangan.disabled = false;
            }
        }
    }

    if (btnSubmitBerhalangan) {
        btnSubmitBerhalangan.addEventListener('click', handleSendPesanIzin);
    }

    if (inputAlasanBerhalangan) {
        inputAlasanBerhalangan.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSendPesanIzin();
            }
        });
    }

    function getInitialsIzin(name) {
        if (!name) return 'P';
        const parts = name.trim().split(/\s+/);
        if (parts.length >= 2) {
            return (parts[0][0] + parts[1][0]).toUpperCase();
        }
        return parts[0].substring(0, 2).toUpperCase();
    }

    function formatTanggalIzin(ts) {
        if (!ts) return '-';
        const d = new Date(ts);
        if (isNaN(d.getTime())) return String(ts);
        const day = d.getDate();
        const month = BULAN_INDONESIA_IZIN[d.getMonth()];
        const year = d.getFullYear();
        return `${day} ${month} ${year}`;
    }

    function formatJamIzin(ts) {
        if (!ts) return '-';
        const d = new Date(ts);
        if (isNaN(d.getTime())) return String(ts);
        const hh = String(d.getHours()).padStart(2, '0');
        const mm = String(d.getMinutes()).padStart(2, '0');
        return `${hh}:${mm}`;
    }

    function formatStatusBacaIzin(statusBaca) {
        if (!statusBaca || statusBaca.toLowerCase() === 'belum dibaca') {
            return 'Belum Dibaca';
        }
        return 'Dibaca';
    }

    function escapeHtmlIzin(str) {
        if (!str) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }

    // --- 6. EKSEKUSI AWAL ---
    loadData();
});
