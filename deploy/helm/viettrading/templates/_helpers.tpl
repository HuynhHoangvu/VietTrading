{{- define "vt.labels" -}}
app.kubernetes.io/part-of: viettrading
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ .Chart.Name }}-{{ .Chart.Version }}
{{- end }}

{{/* dict "root" $ "name" "api" */}}
{{- define "vt.image" -}}
{{ .root.Values.image.registry }}-{{ .name }}:{{ required "đặt image.tag bằng mã commit" .root.Values.image.tag }}
{{- end }}

{{- define "vt.secretEnv" -}}
- name: {{ .key }}
  valueFrom: {secretKeyRef: {name: {{ .root.Values.existingSecret }}, key: {{ .key }}}}
{{- end }}

{{/* Biến cho ảnh api. MYSQL_PASSWORD đứng trước DATABASE_URL thì $(…) mới được thay */}}
{{- define "vt.apiEnv" -}}
{{ include "vt.secretEnv" (dict "root" . "key" "MYSQL_PASSWORD") }}
{{ include "vt.secretEnv" (dict "root" . "key" "JWT_SECRET") }}
- name: DATABASE_URL
  value: mysql+pymysql://{{ .Values.mysql.user }}:$(MYSQL_PASSWORD)@{{ .Values.mysql.host }}:3306/{{ .Values.mysql.database }}
- name: REDIS_URL
  value: redis://{{ .Values.redis.host }}:6379/0
{{- end }}

{{/* Biến cho ảnh collector */}}
{{- define "vt.collectorEnv" -}}
- {name: DB_HOST, value: {{ .Values.mysql.host }}}
- {name: DB_PORT, value: "3306"}
- {name: DB_USER, value: {{ .Values.mysql.user }}}
- {name: DB_NAME, value: {{ .Values.mysql.database }}}
- name: DB_PASSWORD
  valueFrom: {secretKeyRef: {name: {{ .Values.existingSecret }}, key: MYSQL_PASSWORD}}
- {name: REDIS_URL, value: "redis://{{ .Values.redis.host }}:6379/0"}
{{- end }}

{{- define "vt.podSecurity" -}}
runAsNonRoot: true
runAsUser: {{ . }}
seccompProfile: {type: RuntimeDefault}
{{- end }}

{{- define "vt.lockedDown" -}}
allowPrivilegeEscalation: false
readOnlyRootFilesystem: true
capabilities: {drop: [ALL]}
{{- end }}
