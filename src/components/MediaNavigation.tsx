import { AppLink } from '~/ui/AppLink';
import type { ComponentChildren, FunctionalComponent as FC } from 'preact';
import { useEffect, useRef } from 'preact/hooks';

import { downloadsAvailable } from '~/lib/downloads';
import { useMediaQuery, useSession } from '~/lib/hooks';
import { focusTarget, keyboardTargets } from '~/lib/keyboard-navigation';
import { PHONE_LAYOUT_QUERY, phoneTabIndex, phoneTabs } from '~/lib/phone-navigation';
import { isTvMode } from '~/lib/tv-mode';
import { social } from '~/lib/social';
import { UnreadBadge } from './Social';

import { Avatar, ButtonLink, Icon } from '~/ui';

const sections = phoneTabs.filter(tab => tab.href !== '/settings');
const downloadsSection = { href: '/downloads', icon: 'download' as const, title: 'Загрузки' };

export type TMediaNavigationProps = {
  path: string;
  selected: string;
  watching?: boolean;
  history?: ComponentChildren;
  updateNotice?: ComponentChildren;
};

export const MediaNavigation: FC<TMediaNavigationProps> = ({
  path,
  selected,
  watching = false,
  history,
  updateNotice,
}) => {
  const narrow = useMediaQuery(PHONE_LAYOUT_QUERY),
    mobile = narrow && !isTvMode(),
    session = useSession();
  const root = useRef<HTMLElement>(null);
  const showDownloads = downloadsAvailable();
  const downloadsSelected = selected === '/downloads' || selected.startsWith('/downloads/');
  const selectedTab = phoneTabIndex(selected.startsWith('/settings/') ? '/settings' : selected);

  useEffect(() => {
    const menu = () => {
      if (!root.current) return;
      const targets = keyboardTargets(root.current),
        target = targets.find(node => node.matches('[aria-current=page],.active')) || targets[0];

      if (target) focusTarget(target);
    };

    window.addEventListener('yumiwatch:menu', menu);

    return () => window.removeEventListener('yumiwatch:menu', menu);
  }, []);

  const content = (
    <>
      <AppLink class="media-brand" tabIndex={-1} href="#/" aria-label="YummyWatch — каталог">
        <img src={`${import.meta.env.BASE_URL}icons/icon.svg`} alt="" width="38" height="38" />
        <span>
          Yummy<span>Watch</span>
          <small>АНИМЕ ПОД РУКОЙ</small>
        </span>
      </AppLink>
      <nav class="media-navigation" aria-label="Разделы медиакаталога">
        {(showDownloads ? [...sections, downloadsSection] : sections).map(section => {
          const active =
            section === downloadsSection ? downloadsSelected : selected === section.href;

          return (
            <AppLink
              key={section.href}
              href={`#${section.href}`}
              class={active ? 'active' : ''}
              aria-current={active ? 'page' : undefined}
            >
              <Icon name={section.icon} size={22} />
              <span>{section.title}</span>
            </AppLink>
          );
        })}
      </nav>
      <div class="media-system-links">
        {session && (
          <>
            <AppLink
              href="#/notifications"
              class={selected === '/notifications' ? 'active' : ''}
              aria-current={selected === '/notifications' ? 'page' : undefined}
            >
              <Icon name="bell" size={22} />
              <span>Уведомления</span>
              <UnreadBadge
                count={social.value.userId === session.user.id ? social.value.notificationCount : 0}
              />
            </AppLink>
            <AppLink
              href="#/messages"
              class={selected === '/messages' ? 'active' : ''}
              aria-current={selected === '/messages' ? 'page' : undefined}
            >
              <Icon name="comment" size={22} />
              <span>Сообщения</span>
              <UnreadBadge
                count={social.value.userId === session.user.id ? social.value.messageCount : 0}
              />
            </AppLink>
          </>
        )}
        <div class="media-settings-row">
          <AppLink class={path.startsWith('/settings') ? 'active' : ''} href="#/settings">
            <Icon name="settings" size={22} />
            <span>Настройки</span>
          </AppLink>
          {updateNotice}
        </div>
        <AppLink
          class={`media-account ${selected === '/profile' || selected === '/account' ? 'active' : ''}`}
          href="#/profile"
          aria-current={selected === '/profile' || selected === '/account' ? 'page' : undefined}
          aria-label={
            session
              ? `${session.verified ? 'Аккаунт' : 'Проверяем аккаунт'} ${session.user.nickname}`
              : 'Твой профиль'
          }
        >
          <span class="media-account-avatar">
            {session ? (
              <Avatar url={session.user.avatar} name={session.user.nickname} />
            ) : (
              <Icon name="user" size={20} />
            )}
          </span>
          <span>{session?.user.nickname || 'Твой профиль'}</span>
        </AppLink>
      </div>
    </>
  );

  return mobile ? (
    <>
      <header class="phone-header" hidden={watching}>
        {history && <div class="media-sidebar-chrome">{history}</div>}
        <AppLink href="#/" class="phone-brand" aria-label="YummyWatch — каталог">
          <img src={`${import.meta.env.BASE_URL}icons/icon.svg`} width="30" height="30" alt="" />
          Yummy<span>Watch</span>
        </AppLink>
        {showDownloads && (
          <ButtonLink
            href="#/downloads"
            variant="icon"
            aria-label="Загрузки"
            aria-current={downloadsSelected ? 'page' : undefined}
            title="Загрузки"
            class="phone-downloads"
          >
            <Icon name="download" size={22} />
          </ButtonLink>
        )}
        {session && (
          <ButtonLink
            href="#/notifications"
            variant="icon"
            aria-label="Уведомления"
            class="phone-notifications"
          >
            <Icon name="bell" size={22} />
            <UnreadBadge
              count={social.value.userId === session.user.id ? social.value.notificationCount : 0}
            />
          </ButtonLink>
        )}
        {updateNotice}
        <ButtonLink
          href="#/profile"
          aria-label={session ? `Аккаунт ${session.user.nickname}` : 'Твой профиль'}
          aria-current={selected === '/profile' ? 'page' : undefined}
          variant="icon"
          class="phone-account"
        >
          {session ? (
            <Avatar url={session.user.avatar} name={session.user.nickname} />
          ) : (
            <Icon name="user" size={22} />
          )}
        </ButtonLink>
      </header>
      <nav ref={root} class="phone-nav" aria-label="Основные разделы" hidden={watching}>
        {phoneTabs.map((section, index) => {
          const active = index === selectedTab;

          return (
            <AppLink
              key={section.href}
              href={`#${section.href}`}
              class={active ? 'active' : ''}
              aria-current={active ? 'page' : undefined}
            >
              <Icon name={section.icon} size={22} />
              <span>{section.title}</span>
            </AppLink>
          );
        })}
      </nav>
    </>
  ) : (
    <aside
      ref={root}
      class={`media-nav ${watching ? 'is-away' : ''}`}
      aria-hidden={watching}
      inert={watching}
      aria-label="Навигация медиакаталога"
    >
      {history && <div class="media-sidebar-chrome">{history}</div>}
      {content}
    </aside>
  );
};
