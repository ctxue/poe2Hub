import { EngineSettings } from './EngineSettings';
import { Check, Layers2 } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../components/ui/card';
import { ToggleGroup, ToggleGroupItem } from '../../components/ui/toggle-group';
import type { Appearance } from '../../lib/appearance';
import './settings.css';

const themes = [
  { value: 'mica-alt', name: 'Mica Alt', description: '随桌面壁纸取色的深色材质' },
  { value: 'solid', name: '纯色', description: '不透明的深灰背景' },
] as const;

export function Settings({ appearance, onAppearanceChange }: {
  appearance: Appearance;
  onAppearanceChange: (appearance: Appearance) => void;
}) {
  return (
    <section className="settings-page data-reveal" aria-label="设置">
      <Card className="settings-appearance">
        <CardHeader className="settings-appearance-heading flex-row items-start gap-3 space-y-0">
          <Layers2 size={19} aria-hidden="true" />
          <div>
            <CardTitle>外观</CardTitle>
            <CardDescription>选择应用的窗口背景</CardDescription>
          </div>
        </CardHeader>
        <CardContent>
          <ToggleGroup type="single" className="settings-themes grid items-stretch gap-3.5" aria-label="窗口背景" value={appearance}
            onValueChange={(value) => {
              if (value === 'solid' || value === 'mica-alt') onAppearanceChange(value);
            }}>
            {themes.map(({ value, name, description }) => (
              <ToggleGroupItem key={value} value={value} className="settings-theme-option" aria-label={name}>
                <span className="settings-theme-preview" data-preview={value} aria-hidden="true">
                  <span className="settings-preview-bar"><i /><i /><i /></span>
                  <span className="settings-preview-rail"><i /><i /><i /></span>
                  <span className="settings-preview-pane"><i /><i /><i /><i /></span>
                </span>
                <span className="settings-theme-description">
                  <strong>{name}</strong>
                  <small>{description}</small>
                  {appearance === value && <Check size={17} aria-hidden="true" />}
                </span>
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </CardContent>
      </Card>
      <EngineSettings />
    </section>
  );
}
