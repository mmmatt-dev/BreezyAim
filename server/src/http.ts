export class Refused extends Error {
    constructor(readonly status: number, message: string) { super(message) }
}

export const json = (value: unknown, headers: Record<string, string> = {}, status = 200) =>
    Response.json(value, { status, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers } })

/** The body, read only as far as it is allowed to go. */
export async function readBody(request: Request, most: number): Promise<Uint8Array> {
    const tooLarge = new Refused(413, `Send at most ${most >> 10} KB`)
    if (Number(request.headers.get('content-length')) > most) throw tooLarge
    const parts: Uint8Array[] = []
    let size = 0
    for await (const part of request.body ?? []) {
        size += part.length
        if (size > most) throw tooLarge
        parts.push(part)
    }
    const out = new Uint8Array(size)
    let at = 0
    for (const part of parts) { out.set(part, at); at += part.length }
    return out
}

export async function readJson(request: Request, most = 1024): Promise<Record<string, unknown>> {
    try {
        const value: unknown = JSON.parse(new TextDecoder().decode(await readBody(request, most)))
        if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
    } catch (error) { if (error instanceof Refused) throw error }
    throw new Refused(400, 'Expected a JSON object')
}
