// Settings → Kea account: the account page itself (who you are, verifying your email, notifications, phone, sign-in
// and security, your data, signing out, the Hub's address), how you use Kea, and how you show on class leaderboards.
import { ModeSettings } from '../ModePicker';
import { HubPanel } from '../../core/account/HubAccount';
import { PackSlot } from '../../core/packs/PackSlot';

export function KeaAccountSettings() {
  return (
    <div className="hubc-settings">
      <HubPanel />
      <div className="sgroup-title sgroup-in">School and Work</div>
      <p className="muted acct-note">They turn on by themselves: School when you connect a class site, join a class or make one; Work when you join an organization.</p>
      <details className="gate-adv">
        <summary>Advanced: show or hide School and Work yourself</summary>
        <ModeSettings />
      </details>
      <PackSlot name="account.settings" />
    </div>
  );
}
