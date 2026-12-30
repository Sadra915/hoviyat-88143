/**
 * HOVIYAT's UI clock adapter.
 *
 * HOVIYAT message and audit timestamps are server-generated in PostgreSQL.
 * This manager is only used for local UI labels and relative-time rendering.
 * There is no MTProto server clock or DC offset in HOVIYAT mode.
 */
export class HoviyatTimeManager {
  getServerTime():number {
    return Math.floor(Date.now()/1000);
  }

  getServerTimeOffset():number {
    return 0;
  }

  toServerTime(timestamp:number):number {
    const value=Number(timestamp);
    if(!Number.isFinite(value)) throw new Error('HOVIYAT_INVALID_TIMESTAMP');
    return value;
  }
}
