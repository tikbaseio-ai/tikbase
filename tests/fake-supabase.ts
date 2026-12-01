// Minimal in-memory stand-in for the slice of supabase-js the image proxies use:
// storage list/upload/getPublicUrl and `from(table).select().eq().order().limit()`.
export type Rows = Record<string, Record<string, unknown>[]>;

export function fakeSupabase(rows: Rows = {}) {
  const objects = new Map<string, { buf: Buffer; contentType: string }>();
  const key = (bucket: string, path: string) => `${bucket}/${path}`;
  const client: any = {
    objects,
    storage: {
      from: (bucket: string) => ({
        list: async (folder: string, opts: { search?: string } = {}) => {
          const prefix = `${bucket}/${folder}/`;
          const data = [...objects.keys()]
            .filter((k) => k.startsWith(prefix))
            .map((k) => ({ name: k.slice(prefix.length), metadata: { mimetype: objects.get(k)!.contentType } }))
            .filter((f) => !opts.search || f.name.includes(opts.search));
          return { data, error: null };
        },
        upload: async (path: string, buf: Buffer, opts: { contentType: string }) => {
          objects.set(key(bucket, path), { buf, contentType: opts.contentType });
          return { error: null };
        },
        getPublicUrl: (path: string) => ({
          data: { publicUrl: `https://store.test/storage/v1/object/public/${bucket}/${path}` },
        }),
      }),
    },
    from: (table: string) => {
      const filters: [string, unknown][] = [];
      let max = Infinity;
      const q: any = {
        select: () => q,
        eq: (col: string, val: unknown) => (filters.push([col, val]), q),
        order: () => q,
        limit: (n: number) => ((max = n), q),
        maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
        then: (ok: any, bad: any) => Promise.resolve({ data: run(), error: null }).then(ok, bad),
      };
      const run = () =>
        (rows[table] || []).filter((r) => filters.every(([c, v]) => r[c] === v)).slice(0, max);
      return q;
    },
  };
  return client;
}

/** Just enough of VercelResponse. */
export function fakeRes() {
  const r: any = {
    headers: {} as Record<string, string>,
    statusCode: 0,
    body: undefined as unknown,
    setHeader(k: string, v: string) {
      r.headers[k] = v;
    },
    status(c: number) {
      r.statusCode = c;
      return r;
    },
    end() {
      return r;
    },
    send(b: unknown) {
      r.body = b;
      return r;
    },
  };
  return r;
}
