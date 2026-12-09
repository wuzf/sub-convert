import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SingboxClient } from '../../../src/core/confuse/client/singbox';

const { fetchWithRetry } = vi.hoisted(() => ({ fetchWithRetry: vi.fn() }));
vi.mock('cloudflare-tools', () => ({ fetchWithRetry }));

describe('singboxClient 上游校验与合并', () => {
    let client: SingboxClient;

    beforeEach(() => {
        client = new SingboxClient();
        fetchWithRetry.mockReset();
    });

    it('正常合并多个分片的 singbox 配置', async () => {
        fetchWithRetry.mockImplementation((url: string) => {
            const payload =
                url === 'u1'
                    ? { outbounds: [{ type: 'selector', tag: 'PROXY', outbounds: ['direct'] }], route: { rules: [{ outbound: 'PROXY' }] } }
                    : { outbounds: [{ type: 'direct', tag: 'direct' }], route: { rules: [{ outbound: 'PROXY' }] } };
            return Promise.resolve({
                ok: true,
                status: 200,
                data: { text: () => Promise.resolve(JSON.stringify(payload)) }
            });
        });

        const result = await client.getConfig(['u1', 'u2']);
        expect(result.outbounds?.map(item => item.tag)).toEqual(['direct', 'PROXY']);
    });

    it('首分片或后续分片返回非 2xx 时必须报错，不能静默忽略', async () => {
        fetchWithRetry.mockImplementation((url: string) => {
            if (url === 'u1') {
                return Promise.resolve({
                    ok: false,
                    status: 502,
                    data: { text: () => Promise.resolve('error code: 502') }
                });
            }
            return Promise.resolve({
                ok: true,
                status: 200,
                data: { text: () => Promise.resolve(JSON.stringify({ outbounds: [{ type: 'direct', tag: 'direct' }] })) }
            });
        });

        await expect(client.getConfig(['u1', 'u2'])).rejects.toThrow('Upstream returned HTTP 502');

        fetchWithRetry.mockImplementation((url: string) => {
            if (url === 'u2') {
                return Promise.resolve({
                    ok: false,
                    status: 503,
                    data: { text: () => Promise.resolve('service unavailable') }
                });
            }
            return Promise.resolve({
                ok: true,
                status: 200,
                data: { text: () => Promise.resolve(JSON.stringify({ outbounds: [{ type: 'direct', tag: 'direct' }] })) }
            });
        });

        await expect(client.getConfig(['u1', 'u2'])).rejects.toThrow('Upstream returned HTTP 503');
    });

    it('上游返回 HTTP 200 但响应体是错误 JSON 对象、空对象、数组或非 JSON 文本时报错', async () => {
        for (const badBody of ['error code: 502', JSON.stringify({ code: 502, message: 'bad gateway' }), '{}', '[]']) {
            fetchWithRetry.mockResolvedValueOnce({
                ok: true,
                status: 200,
                data: { text: () => Promise.resolve(badBody) }
            });

            await expect(client.getConfig(['u1'])).rejects.toThrow('Invalid singbox config in chunk 1');
        }
    });

    it('首分片缺失 route 而后续分片含 route 时报错，防止路由规则丢失', async () => {
        fetchWithRetry.mockImplementation((url: string) => {
            const payload =
                url === 'u1'
                    ? { outbounds: [{ type: 'direct', tag: 'direct' }] }
                    : { outbounds: [{ type: 'direct', tag: 'direct' }], route: { rules: [{ outbound: 'direct' }] } };
            return Promise.resolve({
                ok: true,
                status: 200,
                data: { text: () => Promise.resolve(JSON.stringify(payload)) }
            });
        });

        await expect(client.getConfig(['u1', 'u2'])).rejects.toThrow('missing route while chunk 2 contains route');
    });
});
