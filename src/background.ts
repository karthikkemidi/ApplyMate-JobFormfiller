chrome.action.onClicked.addListener((tab) => {
  if (tab.windowId === undefined) return;
  void chrome.sidePanel.open({ windowId: tab.windowId }).catch((error: unknown) => {
    console.error('Application Autofiller could not open its side panel.', error);
  });
});
