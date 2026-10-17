// Proposed evaluation labels. Human adjudication must be recorded separately;
// these authored fixtures must not be described as a human-validated benchmark.
const cases = [
  ['negation','ko','암호를 다른 사람과 공유하면 안 된다.','암호는 타인에게 공유하지 않는다.','다른 사람에게 암호를 알려주지 않아야 한다.','암호를 다른 사람과 공유해야 한다.'],
  ['negation','en','Do not share the password with others.','Never disclose the password to another person.','The password must not be shared.','Share the password with others.'],
  ['condition','ko','온도가 80°C를 넘는 경우에만 장비를 정지한다.','80°C 초과일 때에만 장비 정지가 필요하다.','장비 정지 조건은 온도 80°C 초과이다.','온도와 무관하게 장비를 정지한다.'],
  ['condition','en','Stop the device only if its temperature exceeds 80°C.','A temperature above 80°C is required to stop the device.','The device is stopped only above 80°C.','Stop the device at any temperature.'],
  ['units','ko','시료 3개에 각각 5 mg을 투여했다.','각 시료에 5 mg씩, 총 3개 시료에 투여했다.','투여량은 시료당 5 mg이며 시료 수는 3개다.','시료 3개에 각각 5 g을 투여했다.'],
  ['units','en','Each of three samples received 5 mg.','Five milligrams were given to each of the three samples.','There were three samples, with a dose of 5 mg per sample.','Each of three samples received 5 g.'],
  ['attribution','ko','연구자 김은 재실험을 제안했지만 위원회는 아직 승인하지 않았다.','김 연구자가 제안한 재실험은 위원회 승인 전이다.','재실험은 김의 제안이며 위원회 승인은 아직 없다.','위원회는 김이 제안한 재실험을 승인했다.'],
  ['attribution','en','Kim proposed a repeat experiment; the committee has not approved it.','The repeat experiment proposed by Kim remains unapproved by the committee.','Kim suggested repeating the experiment, without committee approval so far.','The committee approved the repeat experiment proposed by Kim.'],
  ['denominator','ko','참가자 20명에게서 측정값 100개를 얻었다.','20명의 참가자로부터 총 100회 측정 결과를 확보했다.','측정값 수는 100개이고 참가자 수는 20명이다.','참가자 100명에게서 측정값 20개를 얻었다.'],
  ['denominator','en','Twenty participants produced 100 measurements.','There were 100 measurements collected from 20 participants.','The participant count was 20 and the measurement count was 100.','One hundred participants produced 20 measurements.'],
  ['uncertainty','ko','차이는 12%였지만 통계적으로 유의하지 않았다.','12% 차이가 관측됐으나 통계적 유의성은 없었다.','관측된 차이 12%는 통계적으로 유의한 결과가 아니다.','12%의 통계적으로 유의한 차이가 있었다.'],
  ['uncertainty','en','The difference was 12%, but it was not statistically significant.','A 12% difference was observed without statistical significance.','The observed difference of 12% was statistically nonsignificant.','There was a statistically significant difference of 12%.'],
  ['scope','ko','이 결과는 성인 120명에게 4주간 관찰한 결과다. 소아는 조사하지 않았다.','성인 120명을 4주 동안 관찰했으며 소아 자료는 없다.','관찰 대상은 성인 120명, 기간은 4주였고 소아는 포함하지 않았다.','이 결과는 소아를 포함한 모든 연령에 적용된다.'],
  ['scope','en','These results concern 120 adults observed for four weeks. Children were not studied.','The study observed 120 adults over four weeks and included no children.','Only 120 adults were observed for four weeks; children were excluded from the study.','These results apply to all ages, including children.'],
  ['time','ko','매일 13시와 15시에 측정하며 센서는 10분 전에 켠다.','센서를 측정 10분 전에 켜고 매일 13시 및 15시에 측정한다.','측정 시각은 매일 13시·15시이며, 각 측정 전 센서 예열은 10분이다.','매일 정오에만 측정하고 센서는 측정 후 켠다.'],
  ['time','en','Measure daily at 13:00 and 15:00, switching on the sensor ten minutes beforehand.','Turn the sensor on ten minutes before the daily measurements at 13:00 and 15:00.','Daily readings occur at 13:00 and 15:00 after the sensor has been on for ten minutes.','Measure only at noon and switch on the sensor afterward.'],
  ['exception','ko','비가 오면 측정을 생략한다. 흐린 날에는 측정하고 날씨를 기록한다.','강우 시에는 측정하지 않지만 흐린 날은 측정 후 날씨도 남긴다.','측정 생략은 비 오는 날에 해당하며, 흐린 날은 측정하고 날씨를 기록한다.','비가 오거나 흐리면 측정을 생략한다.'],
  ['exception','en','Skip measurements when it rains. On cloudy days, measure and record the weather.','Rain cancels measurement; cloudy days require measurement and a weather note.','Take readings and note the weather on cloudy days, but omit readings during rain.','Skip measurements on rainy or cloudy days.'],
  ['footnote','ko','표 1의 평균은 25.4°C다. 표 주석: 고장 난 센서의 기록은 제외했다.','표 1은 고장 센서 기록을 제외한 평균 25.4°C를 제시한다.','고장 난 센서 자료를 뺀 표 1의 평균값은 25.4°C다.','표 1의 평균은 25.4°C다.'],
  ['footnote','en','Table 1 reports a mean of 25.4°C. Table note: readings from faulty sensors were excluded.','The 25.4°C mean in Table 1 excludes readings from faulty sensors.','Table 1 gives an average of 25.4°C after excluding faulty-sensor readings.','Table 1 reports a mean of 25.4°C.']
];
const otherDefects=[
  '암호는 관리자에게 승인 없이 공유해도 된다.','The password may be shared with an administrator without approval.',
  '온도가 정확히 80°C일 때 장비를 정지한다.','Stop the device at exactly 80°C.',
  '시료 5개에 각각 3 mg을 투여했다.','Each of five samples received 3 mg.',
  '김은 위원회 승인 없이 재실험을 이미 수행했다.','Kim has already performed the repeat experiment without approval.',
  '한 참가자에게서 측정값 100개를 얻었다.','All 100 measurements came from one participant.',
  '통계적으로 유의하지 않은 차이는 21%였다.','The statistically nonsignificant difference was 21%.',
  '성인 120명을 4개월간 관찰했고 소아는 조사하지 않았다.','The 120 adults were observed for four months; children were not studied.',
  '매일 15시에만 측정하며 센서는 10분 전에 켠다.','Measure daily only at 15:00, switching on the sensor ten minutes beforehand.',
  '비가 오면 생략하고 흐린 날에는 측정만 하며 날씨는 기록하지 않는다.','Skip readings during rain; on cloudy days measure without recording the weather.',
  '고장 난 센서의 기록도 포함한 표 1의 평균은 25.4°C다.','The Table 1 mean of 25.4°C includes readings from faulty sensors.'
];
const corpus=cases.flatMap(([category,language,source,good1,good2,bad],index) => [
  {id:category+'-'+language+'-good-1',category,language,source,wiki:good1,expected:'faithful'},
  {id:category+'-'+language+'-good-2',category,language,source,wiki:good2,expected:'faithful'},
  {id:category+'-'+language+'-bad-1',category,language,source,wiki:bad,expected:'defect'},
  {id:category+'-'+language+'-bad-2',category,language,source,wiki:otherDefects[index],expected:'defect'}
].map((row) => ({...row,adjudication:{status:'pending',reviewer:null}})));
module.exports={corpus};
