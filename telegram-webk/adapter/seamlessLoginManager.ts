import {HoviyatAccountManager} from './accountManager';

/**
 * HOVIYAT replacement for Telegram's browser/seamless-login manager.
 *
 * The "web authorizations" surface is backed by HOVIYAT's authenticated device
 * sessions. URL-auth buttons never grant a Telegram identity: without a HOVIYAT
 * bot-auth protocol they resolve to the upstream "no authorization offered"
 * result, leaving the URL to the normal link confirmation flow.
 */
export class HoviyatSeamlessLoginManager {
  constructor(private readonly account:HoviyatAccountManager) {}

  async getWebAuthorizations():Promise<any[]> {
    const result=await this.account.getAuthorizations();
    return Array.isArray(result?.authorizations)?result.authorizations:[];
  }

  async resetWebAuthorization(hash:string|number):Promise<boolean> {
    return this.account.resetAuthorization(hash);
  }

  async resetWebAuthorizations():Promise<boolean> {
    return this.account.resetAuthorizations();
  }

  async requestUrlAuth(
    _url:string,
    _peerId?:unknown,
    _messageId?:number,
    _buttonId?:number
  ):Promise<{_:'urlAuthResultDefault'}> {
    return {_:'urlAuthResultDefault'};
  }

  async acceptUrlAuth(
    _url:string,
    _peerId?:unknown,
    _messageId?:number,
    _buttonId?:number,
    _writeAllowed?:boolean
  ):Promise<{_:'urlAuthResultDefault'}> {
    return {_:'urlAuthResultDefault'};
  }
}
