import { isValidElement, type ComponentType } from 'react';

export interface FeatureMetadata { id: string; path: string; label: string; description?: string }
// Home cards, icons and menu placement are linked in code like Component, so they stay outside the registered metadata contract.
export interface HomeCardEntry { id: string; order: number; Component: ComponentType; hero?: boolean }
export type FeatureIcon = ComponentType<{ className?: string }>;
const navigations = ['main', 'utility', 'none'] as const;
export type FeatureNavigation = typeof navigations[number];
export interface FeatureEntry extends FeatureMetadata {
  Component: ComponentType; homeCards?: HomeCardEntry[]; icon?: FeatureIcon; navigation?: FeatureNavigation;
}

const isComponent = (value: unknown) => typeof value === 'function'
  || (typeof value === 'object' && value !== null && '$$typeof' in value && !isValidElement(value));

export function validateFeatureMetadata(value: unknown): value is FeatureMetadata {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const object = value as Record<string, unknown>;
  return Object.keys(object).every((key) => ['id', 'path', 'label', 'description'].includes(key))
    && typeof object.id === 'string' && object.id.length <= 48 && /^[a-z][a-z0-9-]*$/.test(object.id)
    && typeof object.path === 'string' && object.path.length <= 128 && /^\/[a-z][a-z0-9/-]*$/.test(object.path)
    && typeof object.label === 'string' && object.label.length >= 1 && object.label.length <= 40
    && (object.description === undefined || (typeof object.description === 'string'
      && object.description.length >= 1 && object.description.length <= 240));
}

export function defineFeatures(features: FeatureEntry[]): FeatureEntry[] {
  if (!features.length) throw new Error('At least one feature is required');
  const ids = new Set<string>();
  const paths = new Set<string>();
  const cards = new Set<string>();
  let heroes = 0;
  for (const { Component, homeCards = [], icon, navigation = 'main', ...metadata } of features) {
    if (!validateFeatureMetadata(metadata) || !Component || ids.has(metadata.id) || paths.has(metadata.path)
      || !navigations.includes(navigation) || (icon !== undefined && !isComponent(icon))) {
      throw new Error('Invalid or duplicate feature registration');
    }
    ids.add(metadata.id); paths.add(metadata.path);
    for (const card of homeCards) {
      if (typeof card.id !== 'string' || card.id.length > 48 || !/^[a-z][a-z0-9-]*$/.test(card.id)
        || !Number.isFinite(card.order) || !card.Component || cards.has(card.id)
        || (card.hero !== undefined && typeof card.hero !== 'boolean') || (card.hero && ++heroes > 1)) {
        throw new Error('Invalid or duplicate home card registration');
      }
      cards.add(card.id);
    }
  }
  return features;
}
