import {DEFAULT_POLARIS_ROOT} from './versions.mjs';
import z from '@deepseek-ai/schemastery';
import {registerPrivacy} from './PPIS/privacy.mjs';
export const name='PPISPrivacy';
export const inject=['llm','sessions'];
export const Config=z.object({polarisRoot:z.string().default(DEFAULT_POLARIS_ROOT)});
export function apply(ctx,config){registerPrivacy(ctx,config.polarisRoot);}
