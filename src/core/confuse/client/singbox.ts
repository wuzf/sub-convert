import type { SingboxOutboundType, SingboxType } from '../../../types';
import { fetchUpstreamText } from '../../../shared/fetch';
import { PsUtil } from '../../../shared/ps';

function parseSingboxChunk(raw: string, index: number): SingboxType {
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        throw new Error(`Invalid singbox config in chunk ${index + 1}: malformed JSON`);
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error(`Invalid singbox config in chunk ${index + 1}: expected JSON object`);
    }
    const config = parsed as Record<string, unknown>;
    if (!Array.isArray(config.outbounds)) {
        throw new Error(`Invalid singbox config in chunk ${index + 1}: missing outbounds`);
    }
    return parsed as SingboxType;
}

function hasSingboxRouteConfig(config: Record<string, any> | null | undefined): boolean {
    const route = config?.route;
    if (!route || typeof route !== 'object' || Array.isArray(route)) {
        return false;
    }
    return (
        (Array.isArray(route.rules) && route.rules.length > 0) ||
        (Array.isArray(route.rule_set) && route.rule_set.length > 0)
    );
}

export class SingboxClient {
    public async getConfig(urls: string[]): Promise<SingboxType> {
        try {
            const result = await Promise.all(urls.map(url => fetchUpstreamText(url)));
            const configs = result.map((it, index) => parseSingboxChunk(it, index));
            return this.mergeConfig(configs);
        } catch (error: any) {
            throw new Error(`Failed to get singbox config: ${error.message || error}`);
        }
    }

    private mergeConfig(configs: SingboxType[]): SingboxType {
        try {
            if (configs.length === 0) {
                return {};
            }

            if (!hasSingboxRouteConfig(configs[0])) {
                for (let i = 1; i < configs.length; i++) {
                    if (hasSingboxRouteConfig(configs[i])) {
                        throw new Error(`Invalid singbox config in chunk 1: missing route while chunk ${i + 1} contains route`);
                    }
                }
            }

            const baseConfig = structuredClone(configs[0]);
            const mergedOutbounds: SingboxOutboundType[] = [];
            const processedBasicConfigs = new Set();
            const outboundConfigs = new Map<
                string,
                {
                    base: any;
                    baseOutbounds: Set<string>;
                    linkOutbounds: Set<string>;
                }
            >();

            // 收集所有配置
            for (const config of configs) {
                if (!config.outbounds?.length) continue;

                for (const outbound of config.outbounds) {
                    if (outbound.outbounds) {
                        const key = `${outbound.type}:${outbound.tag}`;
                        if (!outboundConfigs.has(key)) {
                            const baseOutbounds = new Set(outbound.outbounds.filter(name => !PsUtil.isConfigType(name)));
                            outboundConfigs.set(key, {
                                base: outbound,
                                baseOutbounds,
                                linkOutbounds: new Set()
                            });
                        }
                        outbound.outbounds.forEach(name => {
                            if (PsUtil.isConfigType(name)) {
                                outboundConfigs.get(key)?.linkOutbounds.add(name);
                            }
                        });
                    }
                }
            }

            // 处理基础配置和普通节点
            for (const config of configs) {
                if (!config.outbounds?.length) continue;

                for (const outbound of config.outbounds) {
                    if (outbound.outbounds) continue;

                    if (PsUtil.isConfigType(outbound.tag)) {
                        mergedOutbounds.push(outbound);
                    } else {
                        const key = `${outbound.type}:${outbound.tag}`;
                        if (!processedBasicConfigs.has(key)) {
                            processedBasicConfigs.add(key);
                            mergedOutbounds.push(outbound);
                        }
                    }
                }
            }

            // 处理带outbounds的配置
            for (const [_, data] of outboundConfigs) {
                const newOutbound = { ...data.base };
                const allOutbounds = new Set([...data.baseOutbounds, ...data.linkOutbounds]);
                newOutbound.outbounds = Array.from(allOutbounds);
                mergedOutbounds.push(newOutbound);
            }

            baseConfig.outbounds = mergedOutbounds;
            return baseConfig;
        } catch (error: any) {
            throw new Error(`Failed to merge singbox config: ${error.message || error}`);
        }
    }
}
