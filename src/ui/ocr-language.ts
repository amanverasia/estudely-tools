import type { OcrLanguage } from '../lib/ocr-engine'
import { radioField } from './fields'

const languages: [OcrLanguage, string][] = [['eng', 'English'], ['hin', 'Hindi'], ['guj', 'Gujarati']]

export function ocrLanguageField() {
  const field = radioField('OCR language', languages, 'eng',
    'Choose the main language of the scanned pages. For offline use, save this language in Offline copy.')
  return { ...field, label: () => languages.find(([code]) => code === field.get())![1] }
}
