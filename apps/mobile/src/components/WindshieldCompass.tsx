import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, G, Line, Path, Rect, Text as SvgText } from 'react-native-svg';
import { formatSpeed, type UnitSystem, type WeatherPoint } from '@trip-weather/core';
import { createThemedStyles } from '../theme';

type WindshieldCompassProps = {
  point: WeatherPoint;
  units: UnitSystem;
};

export function WindshieldCompass({ point, units }: WindshieldCompassProps) {
  const { styles, colors } = useStyles();
  const sunRad = ((point.sunRelativeAngle - 90) * Math.PI) / 180;
  const sunX = 64 + Math.cos(sunRad) * 46;
  const sunY = 64 + Math.sin(sunRad) * 46;

  const windRad = ((point.windRelativeAngle - 90) * Math.PI) / 180;
  const windStartX = 64 + Math.cos(windRad) * 50;
  const windStartY = 64 + Math.sin(windRad) * 50;
  const windEndX = 64 + Math.cos(windRad) * 26;
  const windEndY = 64 + Math.sin(windRad) * 26;

  const glareTone =
    point.glareRisk >= 65 ? '#EF4444' : point.glareRisk >= 35 ? '#F59E0B' : '#38BDF8';

  return (
    <View style={styles.box}>
      <Svg width={128} height={128} viewBox="0 0 128 128">
        <Circle cx="64" cy="64" r="54" fill={colors.inset} stroke={colors.border} strokeWidth="1.5" strokeDasharray="4 4" />
        <SvgText x="64" y="18" textAnchor="middle" fontSize="8" fontWeight="700" fill={colors.muted}>
          AHEAD
        </SvgText>

        {point.isDay && point.sunElevation > 0 ? (
          <>
            <Line
              x1={sunX}
              y1={sunY}
              x2="64"
              y2="50"
              stroke={point.glareRisk >= 35 ? '#F59E0B' : '#FCD34D'}
              strokeWidth={point.glareRisk >= 50 ? 9 : 4.5}
              strokeOpacity={point.glareRisk >= 35 ? 0.36 : 0.22}
              strokeLinecap="round"
            />
            <Circle cx={sunX} cy={sunY} r="8" fill="#FFBE2E" stroke="#FFFFFF" strokeWidth="2" />
          </>
        ) : (
          <Circle cx={sunX} cy={sunY} r="6.5" fill="#64748B" stroke="#FFFFFF" strokeWidth="2" opacity={0.55} />
        )}

        {point.windGusts >= 5 ? (
          <G>
            <Line
              x1={windStartX}
              y1={windStartY}
              x2={windEndX}
              y2={windEndY}
              stroke="#0EA5E9"
              strokeWidth="2.8"
              strokeLinecap="round"
            />
            <Circle cx={windEndX} cy={windEndY} r="3" fill="#0EA5E9" />
          </G>
        ) : null}

        <G transform="translate(49, 39)">
          <Rect x="0" y="0" width="30" height="50" rx="10" fill="#1E293B" />
          <Path d="M4 12 Q15 7 26 12 L24 22 Q15 19 6 22 Z" fill="#93C5FD" />
          <Rect x="5" y="23" width="20" height="13" rx="3.5" fill="#334155" />
          <Path d="M6 38 Q15 40 24 38 L25 44 Q15 46 5 44 Z" fill="#64748B" />
          <Rect x="4" y="2" width="5" height="2.5" rx="1" fill="#FEF08A" />
          <Rect x="21" y="2" width="5" height="2.5" rx="1" fill="#FEF08A" />
        </G>
      </Svg>

      <View style={styles.meta}>
        <View style={styles.row}>
          <View style={[styles.dot, { backgroundColor: glareTone }]} />
          <View style={styles.rowText}>
            <Text style={styles.title}>Sun: {point.isDay ? point.sunDirection : 'Below horizon'}</Text>
            <Text style={styles.sub}>
              {point.isDay
                ? `${point.glareRisk}% forward glare · ${Math.round(point.sunElevation)}° elev`
                : 'Night driving — no glare'}
            </Text>
          </View>
        </View>
        <View style={styles.row}>
          <View style={[styles.dot, { backgroundColor: '#0EA5E9' }]} />
          <View style={styles.rowText}>
            <Text style={styles.title}>{point.windRelation}</Text>
            <Text style={styles.sub}>
              {formatSpeed(point.windSpeed, units)} · gusts {formatSpeed(point.windGusts, units)}
            </Text>
          </View>
        </View>
      </View>
    </View>
  );
}

const useStyles = createThemedStyles((colors) => StyleSheet.create({
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 16,
    backgroundColor: colors.inset,
    borderWidth: 1,
    borderColor: colors.border,
  },
  meta: {
    flex: 1,
    gap: 10,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  dot: {
    width: 9,
    height: 9,
    borderRadius: 5,
    marginTop: 5,
  },
  rowText: {
    flex: 1,
  },
  title: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.text,
  },
  sub: {
    fontSize: 12,
    color: colors.secondary,
    marginTop: 1,
  },
}));
