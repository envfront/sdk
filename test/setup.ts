// Registers a DOM for React tests. Core tests inject their own fetch/EventSource/storage.
import { GlobalRegistrator } from '@happy-dom/global-registrator'

if (typeof document === 'undefined') {
  GlobalRegistrator.register()
}
