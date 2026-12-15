import { Menu } from 'lucide-react';
import { Popover } from 'radix-ui';
import { NavLink, useLocation } from 'react-router-dom';
import { LanguageSwitcher } from '@/components/common/LanguageSwitcher';
import { MemberSelector } from '@/components/household/MemberSelector';
import { SyncStatus } from '@/components/household/SyncStatus';
import { ThemeSwitcher } from '@/components/common/ThemeSwitcher';
import { WalletBadge } from '@/components/WalletBadge';
import { useLocale } from '@/contexts/LocaleContext';

const links = [
  ['/', 'venue.nav.home'],
  ['/family', 'venue.nav.family'],
  ['/leaderboard', 'venue.nav.leaderboard'],
  ['/characters', 'characters.title'],
  ['/achievements', 'home.quick.achievements'],
  ['/shop', 'shop.title'],
  ['/profile', 'profile.title'],
] as const;

/** Public pages share navigation; games keep their own compact control bars. */
export function VenueNavigation() {
  const { t, locale } = useLocale();
  const { pathname } = useLocation();
  if (pathname.startsWith('/game/')) return null;
  const navLinks = links.map(([path, key]) => (
    <NavLink key={path} to={path} end={path === '/'}>
      {t(key)}
    </NavLink>
  ));
  return (
    <header className="venue-navigation" lang={locale}>
      <div className="venue-navigation-inner">
        <NavLink to="/" className="venue-brand" aria-label="Game Hub">
          <span aria-hidden="true">中</span>
          <strong>GAME HUB</strong>
        </NavLink>
        <nav className="venue-nav-links" aria-label={t('venue.nav.label')}>
          {navLinks}
        </nav>
        <div className="venue-nav-tools">
          <SyncStatus />
          <MemberSelector />
          <WalletBadge />
          <LanguageSwitcher className="venue-language" />
          <ThemeSwitcher />
          <Popover.Root>
            <Popover.Trigger
              className="venue-menu-trigger"
              aria-label={t('venue.nav.label')}
            >
              <Menu />
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content
                className="venue-menu"
                align="end"
                sideOffset={8}
                aria-label={t('venue.nav.label')}
              >
                <nav aria-label={t('venue.nav.label')}>
                  {navLinks.map((link) => (
                    <Popover.Close key={link.key} asChild>
                      {link}
                    </Popover.Close>
                  ))}
                </nav>
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
        </div>
      </div>
    </header>
  );
}
