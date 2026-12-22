import { create } from 'zustand';
import { useT, type Key } from '../core/i18n';
import { ACTIONS } from '../core/keys';
import { useSettings } from '../core/settings';
import { useApp } from '../core/store';
import { Modal } from '../ui/kit';
import { comboText } from './Settings';
import { startTour } from './Tour';

/*
 * Подсказки по F1: все способы вставки, сочетания клавиш и кнопки мыши.
 * Сочетания берутся из настроек, поэтому окно показывает именно те, что назначил человек.
 */

export const useHelp = create<{ open: boolean }>(() => ({ open: false }));
export const toggleHelp = () => useHelp.setState((s) => ({ open: !s.open }));
const close = () => useHelp.setState({ open: false });

/** Строки разделов: что сделать — как. Сочетание из настроек подставляет `{keys}`. */
const INSERT: [Key, Key][] = [
  ['help.wheel', 'help.wheelHow'],
  ['help.at', 'help.atHow'],
  ['help.slash', 'help.slashHow'],
  ['help.brackets', 'help.bracketsHow'],
];
const TEXT: [Key, Key][] = [
  ['help.frame', 'help.frameHow'],
  ['help.sound', 'help.soundHow'],
  ['help.peek', 'help.peekHow'],
];
const MOUSE: [Key, Key][] = [
  ['help.middle', 'help.middleHow'],
  ['help.right', 'help.rightHow'],
  ['help.dropFile', 'help.dropFileHow'],
  ['help.columns', 'help.columnsHow'],
];

export function HelpLayer() {
  const open = useHelp((s) => s.open);
  return open && <Help />;
}

function Help() {
  const t = useT();
  const keys = useSettings((z) => z.s.keys);
  const shown = (combo: string) => comboText(combo) || t('help.none');
  const rows = (list: [Key, Key][]) => list.map(([what, how]) => (
    <div key={what} className="helprow"><dt>{t(what)}</dt><dd>{t(how, { keys: shown(keys.insert) })}</dd></div>
  ));
  return (
    <Modal title={t('help.title')} close={close} wide>
      <div className="help">
        <section>
          <h3>{t('help.insertTitle')}</h3>
          <dl>{rows(INSERT)}</dl>
          <h3>{t('help.textTitle')}</h3>
          <dl>{rows(TEXT)}</dl>
          <h3>{t('help.mouseTitle')}</h3>
          <dl>{rows(MOUSE)}</dl>
        </section>
        <section>
          <h3>{t('help.keysTitle')}</h3>
          <dl>
            {ACTIONS.map((a) => (
              <div key={a} className="helprow"><dt>{t(`action.${a}`)}</dt><dd><kbd>{shown(keys[a])}</kbd></dd></div>
            ))}
          </dl>
        </section>
      </div>
      <div className="acts">
        <button type="button" className="btn" onClick={() => { close(); startTour(); }}>{t('help.tour')}</button>
        <button type="button" className="btn" onClick={() => { close(); useApp.setState({ section: 'keys' }); }}>{t('help.change')}</button>
        <button type="button" className="btn main" data-first onClick={close}>{t('common.close')}</button>
      </div>
    </Modal>
  );
}
