/**
 * The reusable components of a converted app.
 *
 *  - `COMPONENTS` lists one React component per component type, each with its own CSS.
 *  - `componentTemplates(usedTypes)` writes the files a page uses.
 *  - `renderComponent(…)` writes the JSX for ONE instance: the component, its class, the
 *    props the page gives it and the boxes drawn inside it.
 *
 * A page never repeats markup: a pay button and a back button are both `<Button />` with
 * different props.
 */
import type {PageComponentLike} from '../../source/generatePageSource.js';
import {propsOf} from '../../source/generatePageCss.js';
import {baseType, templateName} from '../tags.js';
import {ASSET_IMAGE_TSX, componentClassName, literalAttribute,
  type ComponentBindings, type ComponentDefinition} from './define.js';
import {compositeProps, propertyTarget} from './properties.js';

export {componentCss, dynamicLookKeys, lookSelector, propertyTarget} from './properties.js';
import {componentCss} from './properties.js';

/**
 * The saved looks of a whole page, as CSS rules for the page's stylesheet.
 * `classes` is the instance class each component is drawn with, so a rule reads
 * `.sale-cart .cart__header { … }` and a developer can change it in page.css.
 */
export function pageLookCss(
  components: readonly PageComponentLike[],
  classes: ReadonlyMap<PageComponentLike, string>,
  designWidth = 0,
): string {
  return components
    .flatMap(component => {
      const props = propsOf(component);
      const position = component.position && typeof component.position === 'object'
        ? component.position as Record<string, unknown> : {};
      // The box it was designed in: its own position, or a width/height saved as a property.
      const size = {width: position.width ?? props.width, height: position.height ?? props.height};
      return componentCss(effectiveType(component), classes.get(component) ?? 'component',
        props, size, designWidth);
    })
    .join('\n');
}

import {button} from './templates/Button.js';
import {calendar} from './templates/Calendar.js';
import {cardGrid} from './templates/CardGrid.js';
import {cart} from './templates/Cart.js';
import {chart} from './templates/Chart.js';
import {container} from './templates/Container.js';
import {dock} from './templates/Dock.js';
import {fieldLabel} from './templates/FieldLabel.js';
import {icon} from './templates/Icon.js';
import {idCard} from './templates/IdCard.js';
import {image} from './templates/Image.js';
import {keyboard} from './templates/Keyboard.js';
import {lineItems} from './templates/LineItems.js';
import {multiPage} from './templates/MultiPage.js';
import {navigation} from './templates/Navigation.js';
import {numpad} from './templates/Numpad.js';
import {page} from './templates/Page.js';
import {pairedScreens} from './templates/PairedScreens.js';
import {popup} from './templates/Popup.js';
import {profileGrid} from './templates/ProfileGrid.js';
import {qrCode} from './templates/QrCode.js';
import {reportView} from './templates/ReportView.js';
import {searchField} from './templates/SearchField.js';
import {selectField} from './templates/SelectField.js';
import {spacemap} from './templates/Spacemap.js';
import {switchControl} from './templates/Switch.js';
import {table} from './templates/Table.js';
import {tabs} from './templates/Tabs.js';
import {text} from './templates/Text.js';
import {textField} from './templates/TextField.js';
import {ticketBoard} from './templates/TicketBoard.js';
import {video} from './templates/Video.js';

export * from './define.js';
export {layoutTree, layoutComponents, absoluteRules, sizeRules, boundsOf, overlapRatio,
 type Bounds, type DesignCanvas, type LayoutNode, type LayoutLeaf, type LayoutBox,
 type LayoutOverlay} from '../layout.js';
export {themeCss, themeVariables, type TenantBrand} from '../css.js';

/** Every component, in the order a page is likely to use them. */
export const COMPONENTS: readonly ComponentDefinition[] = [
  page, popup, container,
  button, text, fieldLabel, image, icon,
  textField, switchControl, selectField, searchField,
  tabs, multiPage, cardGrid, table, chart, video, qrCode,
  numpad, keyboard, dock, navigation, calendar,
  cart, lineItems, ticketBoard, profileGrid, idCard, pairedScreens, spacemap, reportView,
];

const BY_TYPE = new Map<string, ComponentDefinition>();
for (const definition of COMPONENTS) {
  BY_TYPE.set(baseType(definition.type), definition);
  for (const other of definition.also ?? []) BY_TYPE.set(baseType(other), definition);
}

/** The component a Une type is written as (a lookup and a selector share a SelectField). */
export function definitionOf(type: string): ComponentDefinition | undefined {
  return BY_TYPE.get(baseType(type));
}

/**
 * A Smart Input Box (`smart_text`) is drawn exactly as Une draws it: a box the person types in,
 * unless it only shows a value (no change action, not marked editable, and its text is a formula
 * or it is set to display). A plain caption such as "Qty" is the input's own label.
 */
export function isEditableText(component: PageComponentLike): boolean {
  const props = propsOf(component);
  if (baseType(String(component?.type ?? '')) !== 'text') return false;
  const flows = props.actionFlows as Record<string, unknown> | undefined;
  if (props.readonly === false || Boolean(flows && typeof flows === 'object' && flows.change)) return true;
  const formula = (value: unknown): boolean => typeof value === 'string' && (
    /^\s*=/.test(value) || /@[A-Za-z]/.test(value) || /^\s*"/.test(value)
    || /^\s*-?(?:\d+(?:\.\d*)?|\.\d+)\s*[+\-*/&]/.test(value)
    || /^\s*[A-Za-z][A-Za-z0-9_]*\s*\(/.test(value));
  const bound = (typeof props.textSource === 'string' && props.textSource.trim().length > 0)
    || ['label', 'defaultValue', 'value'].some(key => formula(props[key]));
  return !(bound || props.displayMode === 'display');
}

/** The type a component is written as: an editable Smart Input Box is a text field. */
export function effectiveType(component: PageComponentLike): string {
  return isEditableText(component) ? 'smart_textbox' : String(component?.type ?? '');
}

/** The definition of the component an instance is written as. */
export function definitionOfComponent(component: PageComponentLike): ComponentDefinition | undefined {
  return definitionOf(effectiveType(component));
}

/** The component name for a type: `button` -> `Button`. */
export function componentFor(type: string): string {
  return definitionOf(type)?.name ?? templateName(type);
}

export {componentClassName};

/** Every prop of a component, in a stable order (used by tests and by page logic). */
export function componentProps(type: string): Readonly<Record<string, string>> {
  const definition = definitionOf(type);
  if (!definition) return {};
  const out: Record<string, string> = {};
  for (const [prop, kind] of Object.entries(definition.props)) out[prop] = kind;
  return out;
}

/**
 * `components/<Name>.tsx` and `components/<Name>.css` for every type this page uses.
 *
 * A type the converter does not know still gets `Container`, so the page's JSX always
 * has a component to point at.
 */
export function componentTemplates(usedTypes: Set<string>): Array<{path: string; content: string}> {
  const names = new Set<string>();
  for (const type of usedTypes ?? []) names.add(componentFor(type));
  const files: Array<{path: string; content: string}> = [];
  // The pictures of images, cards, lines and people are read by one file, written once.
  if (['Image', 'CardGrid', 'Cart', 'IdCard', 'ProfileGrid'].some(name => names.has(name)))
    files.push({path: 'components/AssetImage.tsx', content: ASSET_IMAGE_TSX});
  // A button and a dock draw the Builder's own icon set, which is one file.
  if (['Button', 'Dock', 'CardGrid', 'TicketBoard'].some(name => names.has(name))) names.add('Icon');
  for (const definition of COMPONENTS) {
    if (!names.has(definition.name)) continue;
    files.push({path: 'components/' + definition.name + '.tsx', content: definition.tsx});
    files.push({path: 'components/' + definition.name + '.css', content: definition.css});
  }
  return files;
}

const isJsxName = (name: string): boolean => /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name);

/**
 * ONE instance of a component, as JSX text.
 *
 * `name` is the instance's own name (`PayButton`): it becomes the class the page's CSS
 * positions (`pay-button`). `children` is already-rendered JSX, so a container holds its
 * boxes without the page knowing about coordinates.
 *
 * A prop value from `bindings` is a TypeScript expression (`"Pay"`, `items`,
 * `String(total)`). A value read from the saved component is plain data and is written
 * as a literal. A formula property is skipped: page logic computes it and passes the
 * result in `bindings`.
 */
export function renderComponent(
  component: PageComponentLike,
  name: string,
  children: string,
  bindings: ComponentBindings,
): string {
  const type = effectiveType(component);
  const definition = definitionOf(type);
  const tag = definition?.name ?? templateName(type);
  const instance = componentClassName(name || tag);
  const attributes: string[] = [];
  const put = (attribute: string, text: string): void => {
    const at = attributes.findIndex(item => item === attribute || item.startsWith(attribute + '='));
    if (at >= 0) attributes.splice(at, 1);
    attributes.push(text);
  };
  const extraClass = bindings?.props?.className;
  put('className', extraClass
    ? 'className={[' + JSON.stringify(instance) + ', ' + extraClass + "].filter(Boolean).join(' ')}"
    : 'className=' + JSON.stringify(instance));

  if (definition) {
    for (const [property, value] of Object.entries(propsOf(component))) {
      // A formula is worked out by page logic; the property is not a literal.
      if (typeof value === 'string' && value.trim().startsWith('=')) continue;
      // A Builder binding (`@Product.Name`) names a field of the record the component draws:
      // the page's hook reads it and passes the value, so it is never printed as text.
      if (typeof value === 'string' && /@[A-Za-z]/.test(value)) continue;
      // The Une property's own prop (`caption` -> `label`), then the component's table of
      // saved keys (`label` of a cart -> `title`, `emptyText` of a table -> `empty`).
      const mapped = propertyTarget(type, property);
      const target = definition.alias?.[property]
        ?? (mapped?.kind === 'prop' ? mapped.prop : property);
      if (target === 'className') continue;
      // A saved placeholder wins over the label, as in the Builder (`placeholder ?? label`).
      if (property === 'label' && target === 'placeholder' && propsOf(component).placeholder) continue;
      const kind = definition.props[target];
      if (!kind || kind === 'handler') continue;
      const written = literalAttribute(kind, value);
      if (written === null) continue;
      put(target, target + written);
    }
    // The lists the Builder keeps as separate keys. The saved looks are page CSS,
    // written by `componentCss` for this instance's class, never inline.
    for (const [prop, expression] of compositeProps(type, propsOf(component))) {
      if (definition.props[prop]) put(prop, prop + '={' + expression + '}');
    }
    for (const [target, expression] of Object.entries(bindings?.props ?? {})) {
      if (!isJsxName(target) || target === 'className') continue;
      const kind = definition.props[target];
      if (!kind || kind === 'handler') continue;
      put(target, target + '={' + expression + '}');
    }
    for (const [handler, expression] of Object.entries(bindings?.handlers ?? {})) {
      if (!isJsxName(handler)) continue;
      if (definition.props[handler] !== 'handler') continue;
      put(handler, handler + '={' + expression + '}');
    }
  } else {
    for (const [target, expression] of Object.entries(bindings?.props ?? {})) {
      if (isJsxName(target) && target !== 'className' && target !== 'visible')
        put(target, target + '={' + expression + '}');
    }
    for (const [handler, expression] of Object.entries(bindings?.handlers ?? {})) {
      if (isJsxName(handler)) put(handler, handler + '={' + expression + '}');
    }
  }

  const open = '<' + tag + ' ' + attributes.join(' ') + ' />';
  const inner = typeof children === 'string' ? children.trim() : '';
  if (definition?.empty || !inner) return open;
  const body = inner.split('\n').map(line => '  ' + line).join('\n');
  return '<' + tag + ' ' + attributes.join(' ') + '>\n' + body + '\n</' + tag + '>';
}
