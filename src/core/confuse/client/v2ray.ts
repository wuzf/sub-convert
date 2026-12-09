import type { V2RayType } from '../../../types/V2Ray';
import { tryBase64Encode } from 'cloudflare-tools';
import { Parser } from '../../parser';

export class V2RayClient extends Parser {
    public async getConfig(_: string[], vps: string[], parsedOriginVps?: string[]): Promise<V2RayType> {
        try {
            let originVps = parsedOriginVps;
            if (!originVps) {
                await this.parse(vps);
                originVps = this.originVps;
            }
            if (!originVps.length) {
                throw new Error('No valid proxy nodes found');
            }
            return tryBase64Encode(originVps.join('\n'));
        } catch (error: any) {
            throw new Error(`Failed to get v2ray config: ${error.message || error}`);
        }
    }
}
