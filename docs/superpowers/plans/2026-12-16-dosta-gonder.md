# Dosta göndər Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fakt/material/sualı dosta göndərmək, alanın qəbul/rədd etməsi, "Sına" rejimi.

**Architecture:** Yeni `public.sends` cədvəli (nüsxə + status), RLS və triggerlər `007_sends.sql`-də. Sayt tərəfi yeni `site/sends.js`, Lentin `sharedRecord` və köçürmə məntiqindən istifadə edir.

**Tech Stack:** Vanilla JS PWA, Supabase (PostgreSQL 16, RLS, Storage), Playwright testləri.

**Spec:** `docs/superpowers/specs/2026-12-16-dosta-gonder-design.md`

## Global Constraints
- Build yoxdur; skript sırası `site/index.html`-dədir; yeni fayl `sw.js` precache siyahısına düşür, `CACHE` → `yaddas-online-v23`.
- UI mətnləri Azərbaycanca. Commit mesajları Azərbaycanca.
- `supabase/test/` real bazada işlədilmir.
- Gündə 200 göndərmə; qeyd ≤ 300 simvol; dəstə ≤ 50 qeyd; cavablanmış sətirlər 30 gün sonra silinir.

## Review Focus
- Dostluq bitəndən sonra köhnə gözləyən göndərmə: silinməlidir, alan onu görməməlidir.
- Göndərən sonra qeydi silir: alanın nüsxəsi və şəkli (qəbula qədər) qalır.
- Göndərilən qeyddə şəxsi sahələr (`note` shareNote olmadan, `srs`, `star`): serverdə atılır.
- Alan iki dəfə "Qəbul et" basır: ikinci nüsxə yaranmamalıdır (id = göndərmənin id-si ilə deterministik).
- Şəkli hələ Storage-də olmayan qeyd: göndərmədən əvvəl yüklənir.

---

### Task 1: SQL `007_sends.sql` + `80_sends_test.sql`
**Files:** Create `supabase/007_sends.sql`, `supabase/test/80_sends_test.sql`; Modify `supabase/test/run.sh`.
- [ ] Testlər: dost olmayana insert → 42501; başqası adına `sender` → 42501; alan `data`-nı dəyişə bilmir; göndərən `status`-u dəyişə bilmir; `srs/star/note` atılır; `result` yalnız quiz-də; `status` bir dəfə dəyişir; dostluq silinəndə pending silinir; alan şəkli oxuyur, üçüncü şəxs oxumur; 201-ci göndərmə gündə yıxılır.
- [ ] `run.sh` 007-ni iki dəfə işlədir və testi işlədir. WSL Ubuntu-da keçir.
- [ ] Commit.

### Task 2: Saxta Supabase `sends` marşrutu
**Files:** Modify `tests/helpers.js`.
- Produces: `state.sends` (massiv), `/rest/v1/sends` GET/POST/PATCH/DELETE eyni RLS qaydaları ilə; storage oxuması alan üçün göndərmədəki şəkillərə icazə.

### Task 3: `site/sends.js` + UI
**Files:** Create `site/sends.js`; Modify `site/index.html`, `site/app.js` (baxış pəncərəsində düymə), `site/feed.js` (köçürməni ortaq et: `copyShared(owner, type, data, extra) -> item`), `site/style.css`, `site/sw.js`.
- Produces: `openSendDialog(items: Item[])`, `openInbox()`, `updateInboxBadge()`.
- Qəbul edilən nüsxənin id-si `'s-' + send.id` (iki dəfə qəbul → eyni qeyd).
- "Bilmədim" + qəbul → `learn: true`.

### Task 4: Brauzer testləri `tests/sends.test.js`
- göndər → alan görür → qəbul → qeydlərdə `@ad` mənbəli nüsxə, şəkil ilə; status göndərəndə "qəbul etdi".
- rədd → qeyd əlavə olunmur, status "rədd etdi".
- sına: cavab gizli, "Bilmədim" → nəticə göndərəndə, qəbul edilən `learn: true`.
- geri çəkmə; ikinci qəbul ikinci nüsxə yaratmır.
- Bütün dəst keçir (`node --test --test-concurrency=1 tests/*.test.js`).
