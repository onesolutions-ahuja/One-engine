/** A small App Studio export used by the Go tests: one app page and one popup. */
export const sampleInput = {
  'login.Custom': {
    apiName: 'login',
    label: 'Login',
    pageType: 'App Page',
    devices: ['Custom'],
    canvasWidth: 1920,
    canvasHeight: 1080,
    canvasFillColor: '#F2F2F7',
    layoutMode: 'free-canvas',
    customTargetMinWidth: 320,
    customTargetMaxWidth: 10000,
    components: [
      {
        id: 'c1', type: 'Custom:smart_container', label: 'LoginBg', visible: true,
        position: { x: 0, y: 0, width: 900, height: 600 },
        properties: { navigatorName: 'LoginBg', backgroundColor: '#F2F2F7', radius: 0, libraryComponentId: 'smart_container' }
      },
      {
        id: 'c2', type: 'Custom:smart_text', label: 'ShopName', visible: true,
        position: { x: 40, y: 20, width: 400, height: 40 },
        properties: {
          navigatorName: 'ShopName', layoutParentId: 'c1', textSize: 24, headerBold: true,
          labelColor: '#101828', textSource: '=@ThisTenant.Company.Name', libraryComponentId: 'smart_text'
        }
      },
      {
        id: 'c3', type: 'Custom:smart_button', label: 'Key1', visible: true,
        position: { x: 10, y: 100, width: 80, height: 80 },
        properties: {
          navigatorName: 'Key1', label: '1', layoutParentId: 'c1', radius: 40, backgroundColor: '#1E293B',
          actionFlows: {
            click: {
              actionType: 'Formula',
              formula: '=IF(LEN(@ThisPage.pin.Value) >= 8, "", ACTIONS(@ThisPage.pin.Value = (@ThisPage.pin.Value & "1"), @ThisPage.LockError.Value = ""))'
            }
          },
          libraryComponentId: 'smart_button'
        }
      },
      {
        id: 'c4', type: 'Custom:smart_card_grid', label: 'StaffGrid', visible: true,
        position: { x: 20, y: 200, width: 700, height: 300 },
        properties: {
          navigatorName: 'StaffGrid', layoutParentId: 'c1', objectApiName: 'StaffMember', filterFormula: '@StaffMember.Active = TRUE',
          textSource: '@StaffMember.Name', cardValue: '=@StaffMember.Role', cardsPerRow: 4, gap: 12,
          actionFlows: {
            click: { actionType: 'Formula', formula: '=ACTIONS(@ThisPage.pin.Value = "")' }
          },
          libraryComponentId: 'smart_card_grid'
        }
      }
    ]
  },
  'confirm.Custom': {
    apiName: 'confirm',
    label: 'Confirm',
    pageType: 'In-Screen Page',
    devices: ['Custom'],
    canvasWidth: 560,
    canvasHeight: 340,
    canvasFillColor: '#ffffff',
    layoutMode: 'free-canvas',
    components: [
      {
        id: 'p1', type: 'Custom:smart_text', label: 'Question', visible: true,
        position: { x: 10, y: 10, width: 400, height: 30 },
        properties: {
          navigatorName: 'Question', textSource: '=IF(ISBLANK(@ThisPage.Input.recordId), "Nothing", @ThisPage.Input.recordId)',
          libraryComponentId: 'smart_text'
        }
      },
      {
        id: 'p2', type: 'Custom:smart_button', label: 'Close', visible: true,
        position: { x: 10, y: 60, width: 100, height: 40 },
        properties: {
          navigatorName: 'Close', label: 'No',
          actionFlows: { click: { actionType: 'Formula', formula: '=CLOSESCREEN()' } },
          libraryComponentId: 'smart_button'
        }
      }
    ]
  }
};

export const sampleSnapshot = {
  tenant: { name: 'The Corner Shop', currency: 'GBP', vatrate: 20 },
  user: { id: 'u1', name: 'Sam', email: 'sam@example.com' },
  objects: {
    StaffMember: [
      { Id: 's1', Name: 'Ada', Role: 'Manager', Active: true, PinSet: true },
      { Id: 's2', Name: 'Ben', Role: 'Cashier', Active: false, PinSet: false }
    ]
  }
};
