import { RateLimiter } from '@openmigrate/shared'

export interface HttpClientConfig {
  baseUrl: string
  headers: Record<string, string>
  /** Max requests per second (sustained). */
  rateLimit: number
  /** Max burst size (defaults to rateLimit * 2). */
  maxBurst?: number
}

export interface HttpResponse<T> {
  data: T
  status: number
  headers: Record<string, string>
}

export class ConnectorHttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: unknown,
    public readonly url: string,
  ) {
    super(`HTTP ${status} from ${url}`)
    this.name = 'ConnectorHttpError'
  }

  get isRateLimited() { return this.status === 429 }
  get isUnauthorized() { return this.status === 401 }
  get isForbidden() { return this.status === 403 }
  get isNotFound() { return this.status === 404 }
}

export class HttpClient {
  private readonly limiter: RateLimiter

  /** Expose auth headers so connectors can use them for direct fetch calls (e.g. attachment downloads). */
  get authHeaders(): Record<string, string> {
    return { ...this.config.headers }
  }

  constructor(private readonly config: HttpClientConfig) {
    this.limiter = new RateLimiter(
      config.maxBurst ?? config.rateLimit * 2,
      config.rateLimit,
    )
  }

  async get<T>(path: string, params?: Record<string, string>): Promise<HttpResponse<T>> {
    const url = this.buildUrl(path, params)
    return this.request<T>('GET', url)
  }

  async post<T>(path: string, body: unknown): Promise<HttpResponse<T>> {
    const url = this.buildUrl(path)
    return this.request<T>('POST', url, body)
  }

  async put<T>(path: string, body: unknown): Promise<HttpResponse<T>> {
    const url = this.buildUrl(path)
    return this.request<T>('PUT', url, body)
  }

  async patch<T>(path: string, body: unknown): Promise<HttpResponse<T>> {
    const url = this.buildUrl(path)
    return this.request<T>('PATCH', url, body)
  }

  private async request<T>(
    method: string,
    url: string,
    body?: unknown,
    attempt = 0,
  ): Promise<HttpResponse<T>> {
    await this.limiter.acquire()

    const response = await fetch(url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...this.config.headers,
      },
      ...(body != null && { body: JSON.stringify(body) }),
    })

    if (response.status === 429) {
      const retryAfter = response.headers.get('Retry-After')
      await this.limiter.onRateLimited(
        retryAfter != null ? Number(retryAfter) : undefined,
      )
      return this.request<T>(method, url, body, attempt + 1)
    }

    // Transient server errors: retry up to 3 times with backoff
    if (response.status >= 500 && attempt < 3) {
      await sleep(Math.pow(2, attempt) * 1000)
      return this.request<T>(method, url, body, attempt + 1)
    }

    const responseBody = await response.json().catch(() => null)

    if (!response.ok) {
      throw new ConnectorHttpError(response.status, responseBody, url)
    }

    const headers: Record<string, string> = {}
    response.headers.forEach((value, key) => { headers[key] = value })

    return { data: responseBody as T, status: response.status, headers }
  }

  private buildUrl(path: string, params?: Record<string, string>): string {
    const url = new URL(path, this.config.baseUrl)
    if (params) {
      Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v))
    }
    return url.toString()
  }
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
