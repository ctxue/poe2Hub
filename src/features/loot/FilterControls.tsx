import { useState } from 'react';
import {
  FilePlus2,
  FileText,
  FolderOpen,
  History,
  Import,
  LoaderCircle,
  RefreshCw,
  Save,
  Undo2,
} from 'lucide-react';
import { Button, Input } from '../../components/ui';
import { Popover, PopoverTrigger, PopoverContent } from '../../components/ui/popover';
import { SegmentedControl } from '../../components/ui/segmented-control';
import { Select } from '../../components/ui/select';
import { dirty, nameError, nextName, outputName, type Draft } from './filterSource';
import type { Directory } from './model';

type FileProps = {
  base: string;
  folder?: Directory;
  busy: string;
  run: (action: string, filename?: string) => void;
};

export function FilterBar({
  base,
  folder,
  busy,
  run,
  panel,
  setPanel,
  choose,
}: FileProps & {
  panel: string;
  setPanel: (next: string) => void;
  choose: (name: string) => void;
}) {
  return (
    <div className="loot-bar loot-filebar">
      <div className="loot-actions">
        <label htmlFor="loot-file">
          <FileText size={15} />
          过滤器底稿
        </label>
        <Select
          id="loot-file"
          title={base || '独立生成'}
          aria-label="过滤器底稿"
          value={base}
          disabled={!!busy && busy !== 'scan'}
          onChange={(e) => choose(e.target.value)}
        >
          <option value="">独立生成</option>
          {base && !folder?.bases.includes(base) && (
            <option value={base} disabled>
              {folder ? '原文件已移走，请重选' : base}
            </option>
          )}
          {folder?.bases.map((n) => (
            <option key={n} value={n}>
              {n.slice(0, -7)}
            </option>
          ))}
        </Select>
        <Button
          size="icon"
          variant="ghost"
          disabled={!!busy}
          title="重新扫描底稿"
          aria-label="重新扫描底稿"
          onClick={() => run('list')}
        >
          <RefreshCw className={busy === 'list' ? 'motion-safe:animate-spin' : ''} />
        </Button>
        <Button
          size="sm"
          variant="outline"
          title="复制 .filter 到游戏过滤目录，自定义音效请保留原相对路径"
          disabled={!!busy}
          onClick={() => run('import')}
        >
          <Import />
          导入底稿
        </Button>
        <Button
          size="icon"
          variant="ghost"
          aria-label="打开过滤器目录"
          title={'打开目录 · ' + (folder?.path ?? '')}
          disabled={!!busy}
          onClick={() => run('open')}
        >
          <FolderOpen />
        </Button>
      </div>
      <SegmentedControl
        label="过滤器编辑方式"
        options={[
          { value: 'source', label: '规则编辑' },
          { value: 'market', label: '行情分档' },
        ]}
        value={panel}
        onValueChange={setPanel}
      />
    </div>
  );
}

export function FilterActions({
  base,
  folder,
  busy,
  run,
  draft,
  invalid,
  custom,
  onName,
  undo,
}: FileProps & {
  draft?: Draft;
  invalid: number;
  custom: string;
  onName: (name: string) => void;
  undo?: () => void;
}) {
  const [popup, setPopup] = useState('');
  const files = folder?.bases ?? [];
  const suggestion = nextName(base, files);
  const filename = custom.trim() ? outputName(base, custom) : suggestion;
  const error = nameError(filename, files);
  const canSave = !!draft && !!folder && invalid < 0 && (!base || files.includes(base)) && !busy;
  const changed = !!draft && dirty(draft);
  const backup = !!folder?.backups.includes(base);
  const paths = folder?.path;
  const open = (key: string) => ({
    open: popup === key,
    onOpenChange: (v: boolean) => setPopup(v ? key : ''),
  });
  const submit = (action: string) => {
    setPopup('');
    run(action, action === 'save' ? filename : base);
  };
  return (
    <div className="loot-actions loot-save">
      {changed && <small className="loot-dirty">有未保存的修改</small>}
      <Button
        size="sm"
        variant="ghost"
        title="撤销上一步"
        aria-label="撤销上一步"
        disabled={!undo || !!busy}
        onClick={undo}
      >
        <Undo2 />
        撤销
      </Button>
      {base && (
        <>
          {backup && (
            <Popover {...open('restore')}>
              <PopoverTrigger asChild>
                <Button
                  size="icon"
                  variant="ghost"
                  title="还原上一版"
                  aria-label="还原上一版"
                  disabled={!draft || !!busy}
                >
                  <History />
                </Button>
              </PopoverTrigger>
              <PopoverContent className="loot-pop loot-confirm" align="end">
                <strong>还原上一版</strong>
                <p className="loot-path">{base}</p>
                <p>将用备份替换当前文件，并放弃当前草稿中的修改。</p>
                <Button size="sm" disabled={!draft || !!busy} onClick={() => submit('restore')}>
                  确认还原
                </Button>
              </PopoverContent>
            </Popover>
          )}
          <Popover {...open('update')}>
            <PopoverTrigger asChild>
              <Button size="sm" variant="outline" disabled={!canSave || !changed}>
                <Save />
                保存当前文件
              </Button>
            </PopoverTrigger>
            <PopoverContent className="loot-pop loot-confirm" align="end">
              <strong>保存到当前文件？</strong>
              <p className="loot-path" title={paths}>
                {base}
              </p>
              <p>将更新游戏过滤目录中的这份文件。修改前会在 poe2Hub-backups 中备份上一版。</p>
              <div className="loot-bar">
                <Button size="sm" variant="ghost" onClick={() => setPopup('')}>
                  取消
                </Button>
                <Button size="sm" disabled={!canSave || !changed} onClick={() => submit('update')}>
                  备份并保存
                </Button>
              </div>
            </PopoverContent>
          </Popover>
        </>
      )}
      <Popover {...open('save')}>
        <PopoverTrigger asChild>
          <Button size="sm" disabled={!canSave}>
            {busy && busy !== 'scan' ? (
              <LoaderCircle className="motion-safe:animate-spin" />
            ) : (
              <FilePlus2 />
            )}
            生成新文件
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="loot-pop loot-confirm">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (canSave && !error) submit('save');
            }}
          >
            <div className="loot-bar">
              <strong>生成新文件</strong>
              <small>{draft?.blocks.length} 条规则</small>
            </div>
            <label htmlFor="loot-filename">
              文件名
              {custom && (
                <Button type="button" size="sm" variant="ghost" onClick={() => onName('')}>
                  恢复默认
                </Button>
              )}
            </label>
            <Input
              id="loot-filename"
              aria-label="自定义过滤器名称"
              value={custom}
              placeholder={suggestion.slice(0, -7)}
              onChange={(e) => onName(e.target.value)}
            />
            <p className={error ? 'loot-warning' : 'loot-path'}>{error || filename}</p>
            <p>保存到游戏过滤目录，保留原文件。生成后可在游戏设置中选择并重载。</p>
            <div className="loot-bar">
              <Button size="sm" type="button" variant="ghost" onClick={() => setPopup('')}>
                取消
              </Button>
              <Button size="sm" disabled={!canSave || !!error}>
                确认生成
              </Button>
            </div>
          </form>
        </PopoverContent>
      </Popover>
    </div>
  );
}
