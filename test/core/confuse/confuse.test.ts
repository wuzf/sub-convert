import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Confuse } from '../../../src/core/confuse';
import { V2RayClient } from '../../../src/core/confuse/client/v2ray';

const { fetchWithRetry } = vi.hoisted(() => ({ fetchWithRetry: vi.fn() }));
vi.mock('cloudflare-tools', async importOriginal => {
    const actual = await importOriginal<typeof import('cloudflare-tools')>();
    return {
        ...actual,
        fetchWithRetry
    };
});

describe('confuse 订阅源拉取与 v2ray 复用校验', () => {
    const rawNode = 'vless://11111111-1111-1111-1111-111111111111@203.0.113.10:443?encryption=none&security=tls#demo';

    beforeEach(() => {
        fetchWithRetry.mockReset();
    });

    it('缺少 url 参数时报错', async () => {
        const confuse = new Confuse({ BACKEND: 'https://url.v1.mk', CHUNK_COUNT: '20' } as unknown as Env);
        const req = new Request('https://sub-convert.wzf.workers.dev/sub?target=clash');

        await expect(confuse.setSubUrls(req)).rejects.toThrow('Missing subscription url');
    });

    it('上游节点源返回 HTTP 502 且无有效节点时报错，不生成空订阅列表', async () => {
        fetchWithRetry.mockResolvedValue({
            ok: false,
            status: 502,
            data: { text: () => Promise.resolve('error code: 502') }
        });

        const confuse = new Confuse({ BACKEND: 'https://url.v1.mk', CHUNK_COUNT: '20' } as unknown as Env);
        const req = new Request('https://sub-convert.wzf.workers.dev/sub?target=clash&url=https%3A%2F%2Fexample.com%2Fv2ray.txt');

        await expect(confuse.setSubUrls(req)).rejects.toThrow('No valid proxy nodes found from subscription source');
    });

    it('多订阅源部分可用（1 个 502 + 1 个正常）时保留可用节点且不误杀', async () => {
        const encoded = Buffer.from(rawNode, 'utf8').toString('base64');
        fetchWithRetry.mockImplementation((url: string) => {
            if (url === 'https://bad.example.com/sub') {
                return Promise.resolve({
                    ok: false,
                    status: 502,
                    data: { text: () => Promise.resolve('error code: 502') }
                });
            }
            return Promise.resolve({
                ok: true,
                status: 200,
                data: { text: () => Promise.resolve(encoded) }
            });
        });

        const confuse = new Confuse({ BACKEND: 'https://url.v1.mk', CHUNK_COUNT: '20' } as unknown as Env);
        const req = new Request(
            'https://sub-convert.wzf.workers.dev/sub?target=clash&url=https%3A%2F%2Fbad.example.com%2Fsub%7Chttps%3A%2F%2Fgood.example.com%2Fsub'
        );

        await expect(confuse.setSubUrls(req)).resolves.toBeUndefined();
        expect(confuse.vpsStore?.size).toBe(1);
    });

    it('v2ray 目标复用已解析节点，不二次请求上游订阅源', async () => {
        const encoded = Buffer.from(rawNode, 'utf8').toString('base64');
        fetchWithRetry.mockResolvedValue({
            ok: true,
            status: 200,
            data: { text: () => Promise.resolve(encoded) }
        });

        const confuse = new Confuse({ BACKEND: 'https://url.v1.mk', CHUNK_COUNT: '20' } as unknown as Env);
        const req = new Request('https://sub-convert.wzf.workers.dev/sub?target=v2ray&url=https%3A%2F%2Fexample.com%2Fv2ray.txt');

        await confuse.setSubUrls(req);
        const result = await confuse.getV2RayConfig();

        expect(fetchWithRetry).toHaveBeenCalledTimes(1);
        expect(Buffer.from(result, 'base64').toString('utf8')).toContain('203.0.113.10:443');
    });

    it('v2rayClient 独立调用且解析结果为空时报错，不返回空串', async () => {
        fetchWithRetry.mockResolvedValue({
            ok: false,
            status: 502,
            data: { text: () => Promise.resolve('error code: 502') }
        });

        const v2ray = new V2RayClient(['https://example.com/v2ray.txt']);
        await expect(v2ray.getConfig([], ['https://example.com/v2ray.txt'])).rejects.toThrow('Failed to get v2ray config');
    });
});
