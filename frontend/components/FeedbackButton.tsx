'use client';

import { ChangeEvent, FormEvent, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const FEEDBACK_URL = process.env.NEXT_PUBLIC_FEEDBACK_URL ?? '';
const CATEGORIES = ['개선 요청', '오류 제보', '기능 추가', '기타'];
const NAME_KEY = 'feedback-name';
const WAIT_MS = 30000;

// 첨부 제한
const MAX_FILES = 3;
const MAX_TOTAL = 6 * 1024 * 1024; // 합계 6MB
const ALLOWED_EXT = [
  'png', 'jpg', 'jpeg', 'gif', 'webp',
  'pdf', 'txt', 'csv', 'xlsx', 'xls', 'docx', 'doc', 'pptx', 'ppt',
];

const fmtSize = (n: number) =>
  n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))}KB` : `${(n / 1024 / 1024).toFixed(1)}MB`;

const extOf = (name: string) => (name.split('.').pop() ?? '').toLowerCase();

const toBase64 = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => {
      const s = String(r.result ?? '');
      resolve(s.slice(s.indexOf(',') + 1));
    };
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });

export default function FeedbackButton() {
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [category, setCategory] = useState(CATEGORIES[0]);
  const [message, setMessage] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const [lastSent, setLastSent] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setMounted(true);
    try {
      setName(localStorage.getItem(NAME_KEY) ?? '');
    } catch {}
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const close = () => {
    setOpen(false);
    setDone(false);
    setError('');
  };

  const onPick = (e: ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (picked.length === 0) return;
    setError('');

    const next = [...files];
    for (const f of picked) {
      if (!ALLOWED_EXT.includes(extOf(f.name))) {
        return setError(
          `"${f.name}"은(는) 첨부할 수 없는 형식이에요. (이미지, PDF, 엑셀, 워드, PPT, txt, csv만 가능)`
        );
      }
      if (next.some((x) => x.name === f.name && x.size === f.size)) {
        return setError(`"${f.name}"은(는) 이미 첨부했어요.`);
      }
      if (next.length >= MAX_FILES) {
        return setError(`첨부는 최대 ${MAX_FILES}개까지 가능해요.`);
      }
      next.push(f);
    }
    const total = next.reduce((s, f) => s + f.size, 0);
    if (total > MAX_TOTAL) {
      return setError(`첨부 파일 합계는 ${fmtSize(MAX_TOTAL)} 이하여야 해요. (현재 ${fmtSize(total)})`);
    }
    setFiles(next);
  };

  const removeFile = (idx: number) => setFiles((fs) => fs.filter((_, i) => i !== idx));

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    const n = name.trim();
    const m = message.trim();
    if (!n) return setError('이름을 입력해 주세요.');
    if (!m) return setError('내용을 입력해 주세요.');
    if (!FEEDBACK_URL)
      return setError('건의함 주소가 아직 설정되지 않았어요. 담당자에게 알려주세요.');
    const wait = WAIT_MS - (Date.now() - lastSent);
    if (wait > 0)
      return setError(`잠시 후 다시 보내주세요. (${Math.ceil(wait / 1000)}초)`);

    setSending(true);
    try {
      const attachments = await Promise.all(
        files.map(async (f) => ({
          name: f.name,
          type: f.type || 'application/octet-stream',
          data: await toBase64(f),
        }))
      );
      // Apps Script는 CORS 응답을 주지 않으므로 no-cors + text/plain 으로 전송
      await fetch(FEEDBACK_URL, {
        method: 'POST',
        mode: 'no-cors',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ name: n, category, message: m, attachments }),
      });
      try {
        localStorage.setItem(NAME_KEY, n);
      } catch {}
      setLastSent(Date.now());
      setMessage('');
      setFiles([]);
      setDone(true);
    } catch {
      setError('전송에 실패했어요. 네트워크를 확인하고 다시 시도해 주세요.');
    } finally {
      setSending(false);
    }
  };

  if (!mounted) return null;

  const totalSize = files.reduce((s, f) => s + f.size, 0);

  return createPortal(
    <>
      <button
        onClick={() => setOpen(true)}
        className="fixed right-3 top-3 z-[60] rounded border border-cyan-400/60 bg-[#04141a]/90 px-3 py-1.5 font-mono text-xs font-bold text-cyan-100 shadow-[0_0_12px_rgba(34,211,238,0.35)] backdrop-blur transition hover:bg-cyan-400/15 hover:shadow-[0_0_18px_rgba(34,211,238,0.6)]"
      >
        💬 건의함
      </button>

      {open && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-4"
          onClick={close}
        >
          <div
            className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-lg border border-cyan-400/50 bg-[#061a22] p-5 text-cyan-50 shadow-[0_0_30px_rgba(34,211,238,0.3)]"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="건의함"
          >
            <div className="mb-3 flex items-center justify-between">
              <h2 className="font-mono text-base font-bold text-cyan-200">💬 건의함</h2>
              <button onClick={close} aria-label="닫기" className="text-cyan-300 hover:text-white">
                ✕
              </button>
            </div>

            {done ? (
              <div className="py-6 text-center">
                <p className="text-lg font-bold text-emerald-300">접수됐어요, 감사합니다 🙌</p>
                <p className="mt-1 text-sm text-cyan-200/70">소중한 의견은 담당자가 확인할게요.</p>
                <button
                  onClick={close}
                  className="mt-4 rounded border border-cyan-400/60 px-4 py-1.5 text-sm font-bold hover:bg-cyan-400/15"
                >
                  닫기
                </button>
              </div>
            ) : (
              <form onSubmit={onSubmit} className="space-y-3">
                <p className="text-xs text-cyan-200/70">
                  개선할 점이나 바라는 점을 자유롭게 남겨 주세요.
                </p>
                <label className="block text-xs font-bold text-cyan-200">
                  이름 *
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    maxLength={30}
                    className="mt-1 w-full rounded border border-cyan-400/40 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-cyan-300"
                  />
                </label>
                <label className="block text-xs font-bold text-cyan-200">
                  분류
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="mt-1 w-full rounded border border-cyan-400/40 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-cyan-300"
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-xs font-bold text-cyan-200">
                  내용 * <span className="font-normal text-cyan-300/60">({message.length}/1000)</span>
                  <textarea
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    maxLength={1000}
                    rows={5}
                    className="mt-1 w-full resize-none rounded border border-cyan-400/40 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-cyan-300"
                  />
                </label>

                <div className="text-xs font-bold text-cyan-200">
                  파일 첨부{' '}
                  <span className="font-normal text-cyan-300/60">
                    (선택, 최대 {MAX_FILES}개 · 합계 {fmtSize(MAX_TOTAL)})
                  </span>
                  <input
                    ref={fileRef}
                    type="file"
                    multiple
                    accept={ALLOWED_EXT.map((x) => '.' + x).join(',')}
                    onChange={onPick}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    disabled={files.length >= MAX_FILES}
                    className="mt-1 w-full rounded border border-dashed border-cyan-400/50 bg-black/30 py-2 text-sm font-bold text-cyan-100 transition hover:bg-cyan-400/10 disabled:opacity-40"
                  >
                    📎 파일 선택
                  </button>
                  {files.length > 0 && (
                    <ul className="mt-2 space-y-1">
                      {files.map((f, i) => (
                        <li
                          key={f.name + f.size}
                          className="flex items-center justify-between gap-2 rounded border border-cyan-400/30 bg-black/30 px-2 py-1 font-normal"
                        >
                          <span className="min-w-0 flex-1 truncate text-cyan-50">{f.name}</span>
                          <span className="shrink-0 text-cyan-300/70">{fmtSize(f.size)}</span>
                          <button
                            type="button"
                            onClick={() => removeFile(i)}
                            aria-label={`${f.name} 삭제`}
                            className="shrink-0 text-red-300 hover:text-red-200"
                          >
                            ✕
                          </button>
                        </li>
                      ))}
                      <li className="text-right font-normal text-cyan-300/60">
                        합계 {fmtSize(totalSize)}
                      </li>
                    </ul>
                  )}
                </div>

                {error && <p className="text-xs font-bold text-red-300">⚠️ {error}</p>}
                <button
                  type="submit"
                  disabled={sending}
                  className="w-full rounded bg-cyan-500 py-2 text-sm font-bold text-black transition hover:bg-cyan-400 disabled:opacity-50"
                >
                  {sending ? '보내는 중...' : '보내기'}
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </>,
    document.body
  );
}
