import { AppLink } from '~/ui/AppLink';
import type { FunctionalComponent as FC } from 'preact';

import { version } from '../../package.json';
import type { InstallPrompt } from '~/hooks/useInstallation';
import { isDesktop } from '~/lib/desktop';

import { AccountCard } from './Account';
import { DiscordSettingsCard } from './DiscordSettings';
import { InterfaceSettingsCard } from './InterfaceSettings';
import { VoiceRankingSettings } from './VoiceRankingSettings';
import { DownloadSettingsCard } from './DownloadSettings';
import { PlaybackSettingsCard } from './PlaybackSettings';
import { ProxySettingsCard } from './ProxySettings';
import { NotificationSettingsCard } from './Social';
import { Button, ButtonLink, Icon, SettingsCard } from '~/ui';

export type { InstallPrompt } from '~/hooks/useInstallation';

export type TSettingsProps = {
  installPrompt?: InstallPrompt;
  install: () => void;
  installed: boolean;
};

export const Settings: FC<TSettingsProps> = ({ installPrompt, install, installed }) => (
  <div class="settings-page" data-tv-vertical>
    <div class="page-heading">
      <h1>Настройки</h1>
    </div>
    <section aria-labelledby="settings-watch">
      <h2 class="settings-section-title" id="settings-watch">
        Просмотр
      </h2>
      <PlaybackSettingsCard />
      <VoiceRankingSettings />
      <DownloadSettingsCard />
    </section>
    <section aria-labelledby="settings-app">
      <h2 class="settings-section-title" id="settings-app">
        Приложение
      </h2>
      <InterfaceSettingsCard />
      <AccountCard />
      <NotificationSettingsCard />
      <DiscordSettingsCard />
    </section>
    <section aria-labelledby="settings-network">
      <h2 class="settings-section-title" id="settings-network">
        Сеть
      </h2>
      <AppLink class="settings-card settings-connection-link" href="#/settings/connection">
        <div class="settings-icon">
          <Icon name="wifi" size={25} />
        </div>
        <div>
          <h2>Подключение к Yummy</h2>
          <p>Токен приложения и состояние серверов</p>
        </div>
        <Icon name="chevron" size={20} />
      </AppLink>
      <ProxySettingsCard />
    </section>
    {!isDesktop() && (
      <SettingsCard
        title={installed ? 'Приложение установлено' : 'Установка приложения'}
        description={
          installed ? undefined : 'Добавь YummyWatch на главный экран для быстрого запуска.'
        }
        icon={<Icon name="download" size={25} />}
      >
        {installPrompt ? (
          <Button onClick={install} variant="primary">
            <Icon name="download" size={18} />
            Установить приложение
          </Button>
        ) : (
          !installed && (
            <div class="install-help">
              <p>
                <strong>iPhone / iPad</strong> — в Safari нажми «Поделиться» → «На экран Домой» →
                «Добавить».
              </p>
              <p>
                <strong>Android</strong> — в меню Chrome нажми «Установить приложение» или «Добавить
                на главный экран».
              </p>
              <p>
                <strong>Компьютер</strong> — используй значок установки в адресной строке Chrome или
                Edge, если он доступен.
              </p>
            </div>
          )
        )}
      </SettingsCard>
    )}
    <div class="about-card">
      <img src={`${import.meta.env.BASE_URL}icons/icon.svg`} width="42" height="42" alt="" />
      <h2>
        YummyWatch <span>v{version}</span>
      </h2>
      <p>Независимый клиент каталога YummyAnime.</p>
      <ButtonLink
        href="https://api.yani.tv/swagger"
        target="_blank"
        rel="noreferrer"
        variant="text"
      >
        Документация API
        <Icon name="external" size={15} />
      </ButtonLink>
    </div>
  </div>
);
