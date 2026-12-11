import type { FunctionalComponent as FC, JSX } from 'preact';
import { useCallback } from 'preact/hooks';

import { usesMacNativePlayback, usesNativePlayback } from '~/lib/native-playback';
import {
  PLAYBACK_QUALITIES,
  PLAYBACK_UPSCALERS,
  UPSCALE_SHARPNESS,
  savePlaybackSettings,
  usePlaybackSettings,
} from '~/lib/playback-settings';
import { isTvMode } from '~/lib/tv-mode';
import { supportsBicubicUpscaling } from '~/lib/bicubic-upscale';

import { Dropdown, Field, Icon, SettingsCard, Toggle } from '~/ui';

const saveUpscale = (value: string) => {
  const mode = PLAYBACK_UPSCALERS.find(option => option.value === value);
  if (mode) savePlaybackSettings({ upscale: mode.value });
};

const bicubicModes = [PLAYBACK_UPSCALERS[0], { value: 'bicubic', label: 'Бикубический' }];

export const VideoUpscaleSetting: FC<{ inSettings?: boolean }> = ({ inSettings }) => {
  const { upscale, bicubicUpscale, upscaleSharpness } = usePlaybackSettings();
  const native = usesNativePlayback();
  if (isTvMode() || (!native && !supportsBicubicUpscaling())) return null;

  const className = inSettings ? 'settings-choice' : 'video-setting-field video-upscale-setting';
  return (
    <>
      <label class={className}>
        <span>Апскейл</span>
        <Dropdown
          aria-label="Апскейл видео"
          value={native ? upscale : bicubicUpscale ? 'bicubic' : 'default'}
          onChange={
            native
              ? saveUpscale
              : value => savePlaybackSettings({ bicubicUpscale: value === 'bicubic' })
          }
          options={native ? PLAYBACK_UPSCALERS : bicubicModes}
        />
      </label>
      <label class={className}>
        <span>Резкость контуров</span>
        <Dropdown
          aria-label="Резкость контуров"
          value={upscaleSharpness}
          onChange={value => {
            const level = UPSCALE_SHARPNESS.find(option => option.value === value);
            if (level) savePlaybackSettings({ upscaleSharpness: level.value });
          }}
          options={UPSCALE_SHARPNESS}
        />
      </label>
      {inSettings && !native && (
        <p class="fine-print">Апскейл и резкость доступны для совместимых видеопотоков.</p>
      )}
    </>
  );
};

export const AutoPictureInPictureSetting: FC = () => {
  const settings = usePlaybackSettings();
  if (!usesMacNativePlayback()) return null;

  return (
    <Toggle
      checked={settings.autoPictureInPicture}
      onChange={event =>
        savePlaybackSettings({ autoPictureInPicture: event.currentTarget.checked })
      }
    >
      Картинка в картинке при выходе из плеера
    </Toggle>
  );
};

export const AutoSkipSettings: FC = () => {
  const settings = usePlaybackSettings();

  const changeOpening = useCallback(
    (event: JSX.TargetedEvent<HTMLInputElement>) =>
      savePlaybackSettings({ autoSkipOpening: event.currentTarget.checked }),
    []
  );

  const changeEnding = useCallback(
    (event: JSX.TargetedEvent<HTMLInputElement>) =>
      savePlaybackSettings({ autoSkipEnding: event.currentTarget.checked }),
    []
  );

  return (
    <div class="auto-skip-settings" role="group" aria-label="Автопропуск">
      <Toggle checked={settings.autoSkipOpening} onChange={changeOpening}>
        Автопропуск опенинга
      </Toggle>
      <Toggle checked={settings.autoSkipEnding} onChange={changeEnding}>
        Автопропуск титров
      </Toggle>
      <small>Только в нашем плеере, по меткам источника. Сцены после титров остаются.</small>
    </div>
  );
};

export const PlaybackSettingsCard: FC = () => {
  const settings = usePlaybackSettings();
  const qualities = [...new Set([...PLAYBACK_QUALITIES, settings.quality])]
    .filter(value => value !== 'auto')
    .sort((a, b) => Number(a) - Number(b));

  const changeQuality = useCallback(
    (value: string) => savePlaybackSettings({ quality: value }),
    []
  );

  return (
    <SettingsCard
      title="Наш плеер"
      description="Качество, обработка изображения и автоматические действия."
      icon={<Icon name="play" size={25} />}
    >
      <Field class="settings-choice" label="Предпочитаемое качество">
        <Dropdown
          aria-label="Предпочитаемое качество"
          value={settings.quality}
          onChange={changeQuality}
          options={[...qualities, 'auto'].map(value => ({
            value,
            label:
              value === 'auto'
                ? 'Авто · до 480p'
                : `${value}p${value === '360' ? ' · экономия трафика' : ''}`,
          }))}
        />
      </Field>
      <VideoUpscaleSetting inSettings />
      <AutoSkipSettings />
      <AutoPictureInPictureSetting />
    </SettingsCard>
  );
};
