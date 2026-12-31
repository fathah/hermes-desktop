# Reasoning effort control

The brain button in the chat composer opens the Faster–Smarter slider and the Fast Mode toggle. The active profile stores Off, Auto or one of seven explicit reasoning levels.

[[src/renderer/src/screens/Chat/ReasoningEffortPicker.tsx#ReasoningEffortPicker]] uses the theme foreground for Auto, Minimal and Low. Medium, High and Extra High use blue. Max adds a violet gradient that brightens at Ultra.

## Fast Mode in the header

The lightning button in the reasoning popover header toggles Fast Mode independently of the slider. It stays in the open dialog until dismissal, and reopening shows the current profile's setting.

[[src/renderer/src/screens/Chat/ReasoningEffortPicker.test.tsx]] verifies that the button saves only the service tier, keeps focus and returns focus to the brain button on Escape. See [[window-chrome#Fast Mode tooltip]] for button states.

## Thinking and extended levels

The first stop at zero saves `none` and requests thinking off. The slider stays active. The next stop is Auto, which restores the model default. Minimal through Ultra select explicit effort.

[[src/shared/reasoning-effort.ts#normalizeReasoningEffort]] keeps `medium`, `xhigh`, `max` and `ultra` distinct. Older profiles with `xhigh` retain that effort, now labeled Extra High. The hint describes provider limits because a model can lower the requested level or require thinking.

## Slider interaction

The thumb and fill follow the pointer continuously. The label, accessible value and saved preference change only when the nearest level changes. On release the thumb settles on that level.

[[src/renderer/src/screens/Chat/ReasoningEffortPicker.tsx#EffortSlider]] measures the span between the first and last thumb centers. Its motion value drives `--effort-frac` for both the thumb and fill. Clicks, key presses and releases use a spring. Reduced motion keeps direct tracking and applies the final position immediately.

## Drag ownership and cancellation

The slider captures one primary pointer so dragging beyond the rail clamps the value at the ends. Release, cancellation and lost capture end tracking. A second pointer cannot change the level or end the first drag.

## Keyboard and direction

Opening the dialog always focuses the slider. Left and Right follow the rail, reversing in right-to-left layouts. Up increases effort and Down decreases it. Home and End select Off and Ultra.

## Stays open until dismissed

The popover stays open across changes. Escape returns focus to the brain button. Pressing that button again or clicking outside also dismisses the popover.

## Retry after a refused save

A refused change restores the saved selection and displays an inline alert. Selecting that level again retries the save without reopening the popover. The latest change owns the error state.

See [[model-selection#Reasoning selection rollback ownership]] for how the hook chooses the saved level during overlapping requests.

## Rollback while dragging

The slider records the last stop crossed during a drag independently of the saved value. Moving within a refused stop cannot repeatedly submit it. Crossing away and back or starting a new drag allows another attempt.

## Composer focus during a reply

When streaming finishes, [[src/renderer/src/screens/Chat/ChatInput.tsx]] preserves keyboard focus inside the reasoning dialog, including on its Fast Mode button, or on the [[model-context#Context popover|context ring]]. This lets the user finish the interaction.

## Legacy HTTP request options

[[src/main/hermes.ts#reasoningRequestForProfile]] sends the profile's explicit effort in both `model_options.reasoning` and the older `reasoning_effort` field. Off disables reasoning. Auto and unknown values omit both fields.

Chat completions, the non-streaming error probe and runs use the same mapping. The gateway adapts each level from Minimal through Ultra to the provider's supported vocabulary.

## Dashboard session overrides

Only a picker change in the current conversation overrides a shared Dashboard session's reasoning. The next prompt or queued follow-up waits for this change. Auto releases the pin, and Off pins `none`.

[[src/renderer/src/screens/Chat/hooks/useDashboardChatTransport.ts#useDashboardChatTransport]] remembers acknowledged choices per session. [[src/renderer/src/screens/Chat/dashboardGatewayClient.ts#DashboardGatewayClient#prepareAuthorityRequest]] uses the same revision and execution generation guards as model changes. Standalone Dashboard sessions skip this mutation.
