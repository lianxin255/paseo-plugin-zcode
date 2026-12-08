type Config = Record<string, unknown>;
type Credentials = Record<string, string>;

export function accountProvider(family: string): string;
export function savedKey(accountIdentity: string): string;

export const accountSelection: Config;
export const builtinTable: { revision: number; config: Config };
export const directLogin: Credentials;
export const linkedLogin: Credentials;
export const linkedLoginWithoutCustomer: Credentials;
export const oldConfig: { provider: Record<string, Config> };
export const emptyConfig: Config;
export const personalConfig: Config;

export const bigmodel: string;
export const custom: string;
export const flash: string;
export const large: string;
export const legacy: string;
export const linkedCustomer: string;
export const personal: string;
export const retired: string;
export const zai: string;
