/**
 * Tippy.js-based popover menu renderer.
 * Creates interactive popup menus with items, options, and callbacks.
 */
import { renderMenu } from 'courthive-components';
import { isFunction } from 'functions/typeOf';
import tippy, { Instance } from 'tippy.js';

type TipsterParams = {
  title?: string;
  options?: any[];
  menuItems?: any[];
  /** Further headed sections, treated like `items`: hidden items dropped, a click closes the menu, empty sections
   *  omitted. Separate from `menuItems`, which carries form inputs (selectPositionAction) and is passed through as is. */
  sections?: { text: string; items: any[] }[];
  coords?: any;
  callback?: (result: any) => void;
  config?: any;
  target?: HTMLElement;
  items?: any[];
};

class TipsterManager {
  private instance: Instance | undefined;

  get current(): Instance | undefined {
    return this.instance;
  }

  destroy = (target?: any): void => {
    if (this.instance) {
      (this.instance as any)?.destroy(true);
      this.instance = undefined;
    }
    if (target?.remove) target.remove();
  };

  create = (params: TipsterParams): Instance | undefined => {
    const { title, options, menuItems = [], sections = [], coords, callback, config } = params;
    let { target, items } = params;
    if (!options?.length && !items?.length && !menuItems) return;

    this.destroy();
    const tippyMenu = document.createElement('div');
    let focusElement: HTMLElement | undefined;

    const visible = (list?: any[]) =>
      list
        ?.filter((i) => !i.hide && !i.disabled)
        .map((i) => ({
          ...i,
          onClick: () => {
            this.destroy(tippyMenu);
            if (isFunction(i.onClick)) i.onClick();
          },
        }));

    const content = () => {
      items =
        visible(items) ||
        options
          ?.filter((o) => !o.hide && !o.disabled)
          .map((o) => ({
            text: typeof o === 'object' ? o.option : o,
            style: o.style,
            onClick: () => {
              if (o.subMenu) {
                this.instance!.setContent('IMPLEMENT SUB MENU');
              } else if (isFunction(o.onClick)) {
                this.destroy(tippyMenu);
                o.onClick();
              } else if (isFunction(callback) && callback) {
                this.destroy(tippyMenu);
                if (typeof o === 'object') {
                  callback({ ...o, coords });
                } else {
                  callback(o);
                }
              }
            },
          }));

      const headed = sections
        .map((section) => ({ text: section.text, items: visible(section.items) ?? [] }))
        .filter((section) => section.items.length);
      const menu = [{ text: title, items }, ...headed, ...menuItems];
      const result = (renderMenu as any)(tippyMenu, menu);
      focusElement = result.focusElement;

      return tippyMenu;
    };

    target = target || coords?.evt?.target;
    if (target) {
      this.instance = tippy(target, {
        content,
        theme: 'light-border',
        trigger: 'click',
        onShown: () => {
          if (focusElement) {
            setTimeout(() => focusElement?.focus(), 0);
          }
        },
        ...config,
      });
      this.instance.show();
      this.instance.setProps({ interactive: true });
    }

    return this.instance;
  };
}

const tipsterManager = new TipsterManager();

export const tipster = tipsterManager.create;
export const destroyTipster = tipsterManager.destroy;
/** The open tipster menu, if any: for a handler that closes its menu on a second click (`isReclick`). */
export const getTipster = (): Instance | undefined => tipsterManager.current;
