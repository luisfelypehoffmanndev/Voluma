import type { ColorValue } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { colors } from '@/theme/tokens';
import { phosphor, type Glyph } from '@/ui/phosphor';

/**
 * Icones do app: Phosphor, monocromaticos (Design/design.md).
 *
 * Contorno por padrao; `filled` troca pela versao preenchida, que e o estado
 * ATIVO (a aba aberta). Os sinais pequenos (mais, menos, setas, visto) usam o
 * peso bold, que nao some a 16px.
 */
export type IconProps = {
  size?: number;
  /** Aceita `ColorValue` para receber direto o `color` que a tab bar entrega. */
  color?: ColorValue;
  /** Mantido por compatibilidade com os desenhos antigos; o Phosphor ignora. */
  strokeWidth?: number;
  filled?: boolean;
};

function icon(glyph: Glyph) {
  return function Icon({ size = 22, color = colors.textPrimary, filled = false }: IconProps) {
    return (
      <Svg width={size} height={size} viewBox="0 0 256 256">
        <Path d={filled ? (glyph.solid ?? glyph.outline) : glyph.outline} fill={color} />
      </Svg>
    );
  };
}

export const ChartIcon = icon(phosphor['chart-bar']);
export const PlusIcon = icon(phosphor['plus']);
export const MinusIcon = icon(phosphor['minus']);
export const CheckIcon = icon(phosphor['check']);
export const ChevronRightIcon = icon(phosphor['caret-right']);
export const ChevronLeftIcon = icon(phosphor['caret-left']);
export const ArrowLeftIcon = icon(phosphor['arrow-left']);
export const TrashIcon = icon(phosphor['trash']);
export const AlertIcon = icon(phosphor['warning-circle']);
export const MoreIcon = icon(phosphor['dots-three']);
export const CloseIcon = icon(phosphor['x']);
export const TodayIcon = icon(phosphor['barbell']);
export const ListIcon = icon(phosphor['list-checks']);
export const PersonIcon = icon(phosphor['user']);
export const GoogleIcon = icon(phosphor['google-logo']);
export const SyncIcon = icon(phosphor['arrows-clockwise']);
export const BarbellIcon = icon(phosphor['barbell']);
export const BodyIcon = icon(phosphor['scales']);
export const PhoneIcon = icon(phosphor['vibrate']);
export const CloudIcon = icon(phosphor['cloud']);
export const HelpIcon = icon(phosphor['question']);
export const InfoIcon = icon(phosphor['info']);
export const PeopleIcon = icon(phosphor['users-three']);
export const ImageIcon = icon(phosphor['image']);
export const ShareIcon = icon(phosphor['share-network']);
export const SignOutIcon = icon(phosphor['sign-out']);
export const FlameIcon = icon(phosphor['fire']);
export const TrophyIcon = icon(phosphor['trophy']);
export const TrendIcon = icon(phosphor['trend-up']);
export const RunIcon = icon(phosphor['person-simple-run']);
