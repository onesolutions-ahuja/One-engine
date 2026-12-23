const CARD_PARTS = ['cardButtonBorderColor', 'cardButtonFill', 'cardButtonShape', 'cardButtonText',
  'cardButtonTextColor', 'cardButtonTextSize', 'cardDescription', 'cardValue', 'footerAlignment',
  'footerBackgroundColor', 'footerBold', 'footerBorderColor', 'footerHeight', 'footerRadius', 'footerShadow',
  'footerTextColor', 'footerTextSize', 'footerWidth', 'footerWrapText', 'supportingAlignment',
  'supportingBackgroundColor', 'supportingBold', 'supportingBorderColor', 'supportingBoxHeight',
  'supportingBoxWidth', 'supportingRadius', 'supportingShadow', 'supportingTextSize', 'supportingWrapText'];
// Settings the published component saves but never draws. Not an opinion:
// goUiNoEffect.test.mjs renders the real web component with each of them
// changed and fails if one ever changes the output.
export const NO_EFFECT = {
  '*': ['visualStyle', 'pageKey', 'pageIcon', 'objectApiName2', 'objectApiName3'],
  smart_calendar: ['labelAlignment'],
  smart_card_grid: ['badgeVisible', 'imageSourceMode'],
  smart_profile_grid: ['badgeVisible', 'imageSourceMode'],
  smart_cart: ['badgeText', 'cardsPerRow', 'selectedRowBorderColor', 'shapeFill', 'wrapText'],
  smart_container: ['badgeAlignment', 'badgeBold', 'badgeText', 'badgeTextColor', 'badgeTextSize',
    'badgeVisible', 'imageSource', 'label', 'labelAlignment', 'labelColor', 'textSize', 'textSource'],
  smart_id_card: ['badgeVisible', 'imageSourceMode', ...CARD_PARTS],
  smart_image: ['badgeVisible', 'gap', 'gridBackgroundColor', 'gridBorderColor', 'gridRadius', 'gridShadow',
    'itemDisabledWhen', 'selectedCardColor', 'selectionMode', 'shapeId', 'supportingTextColor', ...CARD_PARTS],
  smart_label: ['allowImageUpload', 'defaultValueColor', 'inputRows', 'keypad', 'maskInput'],
  smart_navigation: ['labelAlignment', 'selectedTabColor', 'selectedTextColor', 'shapeFill', 'shapeId'],
  smart_search: ['headerBold', 'selectedRowColor'],
  smart_selector: ['allowImageUpload', 'headerBold', 'keypad', 'mandatory', 'maskInput'],
  smart_spacemap: ['imageSource'],
  smart_table: ['defaultValueColor', 'selectedRowBorderColor', 'shapeFill', 'shapeId'],
  smart_tabs: ['firstTabCaption', 'firstTabCustom', 'firstTabValue'],
  smart_textbox: ['displayMode', 'shapeFill'],
  smart_ticket_board: ['badgeBold'],
  smart_toggle: ['label'],
};
export const noEffect = (type, key) => NO_EFFECT['*'].includes(key) || Boolean(NO_EFFECT[type]?.includes(key));

