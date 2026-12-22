/**
 * Root application block structure.
 * Creates main navigation, content areas, tournament container, and drawer components.
 */
import { mountVersionButtons } from './versionButtons';
import { tournamentInfoBlock } from './infoiBlock';
import { initScrollNav } from './initScrollNav';
import { context } from 'services/context';
import { eventBlock } from './eventBlock';

// SVG/D3 version
import { animateLogoFlyThrough, TMXlogoSVG as TMXlogo } from './courtHiveLogoSVG';
import { providerConfig } from 'config/providerConfig';

import {
  SPLASH,
  TOURNAMENTS_TABLE,
  TOURNAMENTS_CONTROL,
  TMX_CONTENT,
  TMX_TOURNAMENTS,
  TMX_PARTICIPATION,
  TMX_FORMAT_WIZARD,
  TMX_TEMPLATES,
  TMX_POLICIES,
  TMX_SETTINGS,
  TMX_DRAWER,
  TIMEPICKER,
  TIMEVALUE,
  NONE,
  TOURNAMENT_CONTAINER,
  TMX_ADMIN,
  SYNC_STALE_LABEL,
} from 'constants/tmxConstants';

const flexColFlexGrow = 'flexcol flexgrow';

export function rootBlock(): HTMLElement {
  const root = document.getElementById('root')!;
  root.appendChild(newBlock());

  // `main` is read before the splash is built because the splash mounts INSIDE
  // it: `.app_shell` grows to fill the viewport, so a splash appended to #root
  // as a sibling would be pushed a full viewport below the fold.
  const main = document.getElementById('navMain')!;

  const branding = providerConfig.get().branding;
  let logo: SVGSVGElement | HTMLImageElement;
  if (branding?.splashLogoUrl) {
    logo = document.createElement('img') as HTMLImageElement;
    logo.src = branding.splashLogoUrl;
    logo.alt = branding.navbarLogoAlt ?? 'Logo';
    logo.style.maxWidth = '450px';
    logo.style.width = '100%';
  } else {
    logo = TMXlogo();
  }
  const splash = document.createElement('div');
  splash.className = 'flexrow flexcenter';
  splash.id = SPLASH;
  splash.appendChild(logo);
  main.appendChild(splash);

  const isRootUrl = !globalThis.location.hash || globalThis.location.hash === '#/' || globalThis.location.hash === '#';
  if (isRootUrl) {
    splash.style.cssText = 'margin-top: 2em; padding-top: 5em; display: flex;';
    const dnav = document.getElementById('dnav');
    if (dnav) dnav.style.display = NONE;
    splash.dataset.animating = 'true';

    if (branding?.splashLogoUrl) {
      // Static image splash — show briefly then navigate
      splash.style.cursor = 'pointer';
      const navigateAway = () => {
        delete splash.dataset.animating;
        splash.style.display = NONE;
        context.router?.navigate(`/${TMX_TOURNAMENTS}`);
      };
      splash.addEventListener('click', navigateAway);
      setTimeout(navigateAway, 2500);
    } else {
      // SVG fly-through animation
      const skipAnimation = animateLogoFlyThrough(logo as SVGSVGElement, {
        delay: 2000,
        duration: 2000,
        courtLineFade: 2000,
        onComplete: () => {
          delete splash.dataset.animating;
          splash.style.display = NONE;
          context.router?.navigate(`/${TMX_TOURNAMENTS}`);
        },
      });
      splash.style.cursor = 'pointer';
      splash.addEventListener('click', skipAnimation);
    }
  } else {
    splash.style.cssText = 'margin-top: 2em; padding-top: 5em; display: none;';
  }

  const tp = document.createElement('div');
  tp.style.display = NONE;
  tp.id = TIMEPICKER;

  const tv = document.createElement('input');
  tv.className = 'timepicker-ui-input';
  tv.id = TIMEVALUE;
  tv.type = 'text';

  tp.appendChild(tv);
  root.appendChild(tp);

  const drawer = document.createElement('section');
  drawer.className = 'drawer drawer--left';
  drawer.dataset.drawerTarget = '';
  drawer.id = TMX_DRAWER;
  drawer.innerHTML = `
      <div class="drawer__overlay" data-drawer-close tabIndex="-1"></div>
      <div class="drawer__wrapper">
        <div class="drawer__header">
          <div class="drawer__title"></div>
          <button
            class="drawer__close"
            style='display: none;'}
            data-drawer-close
            aria-label="Close Drawer"
          ></button>
        </div>
        <div class="drawer__content"></div>
        <div class="drawer__footer"></div>
      </div>
  `;

  root.appendChild(drawer);

  const content = document.createElement('div');
  content.id = TMX_CONTENT;
  content.className = 'springboard flexrow flexcenter';
  content.style.display = NONE;

  const sidenav = document.createElement('div');
  sidenav.id = 'navText';
  sidenav.className = 'navText';
  sidenav.style.display = NONE;
  content.appendChild(sidenav);

  const container = document.createElement('div');
  container.id = TOURNAMENT_CONTAINER;
  container.className = 'flexcol flexcenter tournament_container';
  container.appendChild(tournamentInfoBlock());
  container.appendChild(eventBlock());

  content.appendChild(container);
  main.appendChild(content);

  const tournaments = document.createElement('div');
  tournaments.className = flexColFlexGrow;
  tournaments.style.display = NONE;
  tournaments.id = TMX_TOURNAMENTS;

  const tControl = document.createElement('div');
  tControl.className = 'controlBar flexcol flexgrow flexcenter';
  tControl.id = TOURNAMENTS_CONTROL;
  tournaments.appendChild(tControl);

  const tTable = document.createElement('div');
  tTable.className = 'flexcol flexgrow flexcenter box';
  tTable.id = TOURNAMENTS_TABLE;
  tournaments.appendChild(tTable);

  main.appendChild(tournaments);

  // A subject's schedule reads from the participation index, not from any calendar — see
  // pages/participation/renderProviderSchedulePage.ts. Its own home-context page for that reason.
  const participation = document.createElement('div');
  participation.className = flexColFlexGrow;
  participation.style.display = NONE;
  participation.id = TMX_PARTICIPATION;

  main.appendChild(participation);

  const formatWizard = document.createElement('div');
  formatWizard.className = flexColFlexGrow;
  formatWizard.style.display = NONE;
  formatWizard.id = TMX_FORMAT_WIZARD;

  main.appendChild(formatWizard);

  const admin = document.createElement('div');
  admin.className = flexColFlexGrow;
  admin.style.display = NONE;
  admin.id = TMX_ADMIN;

  main.appendChild(admin);

  const templates = document.createElement('div');
  templates.className = flexColFlexGrow;
  templates.style.display = NONE;
  templates.id = TMX_TEMPLATES;
  main.appendChild(templates);

  const policies = document.createElement('div');
  policies.className = flexColFlexGrow;
  policies.style.display = NONE;
  policies.id = TMX_POLICIES;
  main.appendChild(policies);

  const settings = document.createElement('div');
  settings.className = flexColFlexGrow;
  settings.style.display = NONE;
  settings.id = TMX_SETTINGS;
  main.appendChild(settings);

  initScrollNav();

  return root;
}

function newBlock(): HTMLDivElement {
  const block = document.createElement('div');
  // Carries the flex column that reaches from #root down to the active tab.
  block.className = 'app_shell';
  block.innerHTML = `<div id='dnav'>
    <div class="navbar-item" style="display: flex; flex-wrap: nowrap">
      <div id="provider" style="display: flex; flex-direction: column">
        <div style="font-size: .6em">TMX</div>
      </div>
      <div style="padding-left: 1em" id="pageTitle"> </div>
    </div>
    <div id='trnynav' class="navbar-item" style="display: flex; flex-direction: row;">
      <button type="button" id='o-route' class="tmx-nav-button nav-icon fa-solid fa-trophy"></button>
      <button type="button" id='of-route' class="tmx-nav-button nav-icon fa-solid fa-user-shield"></button>
      <button type="button" id='b-route' class="tmx-nav-button nav-icon fa-solid fa-eye"></button>
      <button type="button" id='p-route' class="tmx-nav-button nav-icon fa-solid fa-user-group"></button>
      <button type="button" id='e-route' class="tmx-nav-button nav-icon fa-solid fa-diagram-project"></button>
      <button type="button" id='m-route' class="tmx-nav-button nav-icon fa-solid fa-table-tennis-paddle-ball"></button>
      <button type="button" id='s2-route' class="tmx-nav-button nav-icon fa-solid fa-calendar-days"></button>
      <button type="button" id='v-route' class="tmx-nav-button nav-icon fa-solid fa-location-dot"></button>
      <button type="button" id='r-route' class="tmx-nav-button nav-icon fa-solid fa-chart-bar"></button>
      <button type="button" id='rg-route' class="tmx-nav-button nav-icon fa-solid fa-clipboard-list" style="display: none;"></button>
      <button type="button" id='chatIndicator' class="tmx-nav-button" style="display:none; position:relative; align-items:center;">
        <i class="nav-icon fa-solid fa-comments" aria-hidden="true"></i>
        <span id='chatBadge' style="display:none; position:absolute; top:0; right:-4px; width:10px; height:10px; background:var(--tmx-container-warning); border-radius:50%; border:2px solid var(--chc-bg-primary);"></span>
      </button>
      <button type="button" id='syncIndicator' class="tmx-nav-button nav-icon fa-solid fa-rotate" style="display:none;"></button>
      <button id='${SYNC_STALE_LABEL}' type='button' class='sync-stale-label' aria-live='polite' hidden></button>
      <button type="button" id='c-route' class="tmx-nav-button nav-icon fa-solid fa-sliders"></button>
      <div id="mobileNav" class="mobile-nav">
        <button id="mobileNavToggle" class="mobile-nav-toggle"></button>
        <div id="mobileNavMenu" class="mobile-nav-menu"></div>
      </div>
    </div>
    <div id='homenav' class="navbar-item" style="display: none; flex-direction: row;">
      <button type="button" id='h-tournaments' class="tmx-nav-button home-nav-icon fa-solid fa-list"></button>
      <button type="button" id='h-schedule' class="tmx-nav-button home-nav-icon fa-solid fa-calendar-days" style="display: none;"></button>

      <button type="button" id='h-templates' class="tmx-nav-button home-nav-icon fa-solid fa-sitemap"></button>
      <button type="button" id='h-policies' class="tmx-nav-button home-nav-icon fa-solid fa-file-shield"></button>
      <button type="button" id='h-rankings' class="tmx-nav-button home-nav-icon fa-solid fa-ranking-star" style="display: none;"></button>
      <button type="button" id='h-console' class="tmx-nav-button home-nav-icon fa-solid fa-gauge-high" style="display: none;"></button>
      <button type="button" id='h-settings' class="tmx-nav-button home-nav-icon fa-solid fa-sliders"></button>
      <div id="mobileHomeNav" class="mobile-nav">
        <button id="mobileHomeNavToggle" class="mobile-nav-toggle"></button>
        <div id="mobileHomeNavMenu" class="mobile-nav-menu"></div>
      </div>
    </div>
    <div class="navbar-item" style="font-size: 1em; display: flex; align-items: center; gap: 2px;">
      <button type="button" id="themeToggle" style="padding: 0 .4em; opacity: 0.7;" class="tmx-nav-button fa-solid fa-moon"></button>
      <button type="button" id="h-stop-impersonating" class="tmx-nav-button fa-solid fa-xmark" style="display:none; padding: 0 .4em; color: var(--tmx-accent-orange);"></button>
      <button type="button" id="login" style="padding-left: .5em" class="tmx-nav-button fa-solid fa-circle-user"></button>
    </div>
  </div>
  <main id="navMain"></main>`;

  mountVersionButtons(block.querySelector<HTMLElement>('#themeToggle')!);
  return block;
}
