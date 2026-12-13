import { previewResponse } from './fixtures';

const PREFIX = '/preview-api';

export function installPreview(): void {
  const realFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith(PREFIX)) return realFetch(input, init);
    await new Promise((r) => setTimeout(r, 300 + Math.random() * 300));
    const method = (init?.method ?? 'GET') as 'GET' | 'PUT' | 'POST';
    // ?fail=1 makes every GET answer 500 so error states can be checked; /platform/me is spared or the shell itself never renders
    if (method === 'GET' && url !== `${PREFIX}/platform/me` && new URLSearchParams(location.search).get('fail') === '1')
      return Response.json({ message: 'Gagal memuat data pratinjau' }, { status: 500 });
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    try {
      return Response.json(previewResponse(method, url.slice(PREFIX.length), body));
    } catch (e) {
      const status = (e as { status?: number }).status ?? 500;
      return Response.json({ message: (e as Error).message }, { status });
    }
  };
}
