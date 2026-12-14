# Settings select menu

The language picker uses a reusable named listbox with a single selected value and independent keyboard focus.

[[src/renderer/src/components/common/SelectMenu.tsx#SelectMenu]] shares the appearance and selection behavior across settings. Choosing an option or pressing Escape closes the list and returns focus to the trigger. Moving focus outside closes it without changing the selection.

## Keyboard navigation

The trigger opens the list with an arrow key and focuses the selected or first option. Arrow keys, Home, and End move focus within the list. Selection changes only when the user activates an option.

## Escape inside a modal

Escape dismisses an open picker, keeps its selection and returns focus to the trigger. A second Escape dismisses the enclosing dialog and restores its opener.

The open picker marks its subtree with `data-handles-escape` so the [[sidebar-navigation#Profile detail modal#Shared modal shell]] defers dismissal during keyboard capture. The picker then handles the key locally. [[src/renderer/src/components/modal/AppModal.test.tsx]] checks both presses with real dialog focus handling.
